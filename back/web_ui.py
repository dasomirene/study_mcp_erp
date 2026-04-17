from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sqlite3
from urllib.parse import parse_qs, unquote, urlparse


BASE_DIR = Path(__file__).resolve().parent
ROOT_DIR = BASE_DIR.parent
FRONT_DIR = ROOT_DIR / "front"

DB_PATH = os.getenv("ERP_DB_PATH", str(BASE_DIR / "erp.db"))
READ_ONLY = os.getenv("READ_ONLY", "false").lower() == "true"
HOST = os.getenv("WEB_UI_HOST", "127.0.0.1")
PORT = int(os.getenv("WEB_UI_PORT", "8000"))
WAREHOUSES = ("WH-A", "WH-B", "WH-C")
PO_STATUSES = ("APPROVED", "PENDING")


def get_conn():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con


def rows(query, params=()):
    with get_conn() as con:
        return [dict(row) for row in con.execute(query, params).fetchall()]


def one(query, params=()):
    with get_conn() as con:
        row = con.execute(query, params).fetchone()
        return dict(row) if row else None


def log_action(action, detail):
    with get_conn() as con:
        con.execute(
            "INSERT INTO audit_logs(action, detail) VALUES(?, ?)",
            (action, json.dumps(detail, ensure_ascii=False)),
        )
        con.commit()




class Handler(BaseHTTPRequestHandler):
    def send_json(self, value, status=200):
        body = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path, content_type):
        try:
            body = path.read_bytes()
        except FileNotFoundError:
            self.send_json({"error": "not found"}, 404)
            return

        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/":
            self.send_file(FRONT_DIR / "index.html", "text/html; charset=utf-8")
            return

        if path == "/styles.css":
            self.send_file(FRONT_DIR / "styles.css", "text/css; charset=utf-8")
            return

        if path == "/app.js":
            self.send_file(FRONT_DIR / "app.js", "application/javascript; charset=utf-8")
            return

        if path == "/api/summary":
            inventory = rows(
                "SELECT item_code, item_name, qty, warehouse FROM inventory ORDER BY item_code"
            )
            purchase_orders = rows(
                """
                SELECT po_id, vendor, item_code, qty, status
                FROM purchase_orders
                ORDER BY po_id
                """
            )
            self.send_json(
                {
                    "read_only": READ_ONLY,
                    "inventory": inventory,
                    "low_stock": [item for item in inventory if item["qty"] <= 10],
                    "purchase_orders": purchase_orders,
                    "approved_purchase_orders": rows(
                        """
                        SELECT po_id, vendor, item_code, qty, status
                        FROM purchase_orders
                        WHERE status = ?
                        ORDER BY po_id
                        """,
                        ("APPROVED",),
                    ),
                }
            )
            return

        if path.startswith("/api/inventory/"):
            item_code = unquote(path.rsplit("/", 1)[-1])
            item = one(
                """
                SELECT item_code, item_name, qty, warehouse
                FROM inventory
                WHERE item_code = ?
                """,
                (item_code,),
            )
            self.send_json(item or {"found": False, "item_code": item_code})
            return

        if path == "/api/purchase-orders":
            status = parse_qs(parsed.query).get("status", [""])[0]
            if status:
                self.send_json(
                    rows(
                        """
                        SELECT po_id, vendor, item_code, qty, status
                        FROM purchase_orders
                        WHERE status = ?
                        ORDER BY po_id
                        """,
                        (status,),
                    )
                )
                return

            self.send_json(
                rows(
                    """
                    SELECT po_id, vendor, item_code, qty, status
                    FROM purchase_orders
                    ORDER BY po_id
                    """
                )
            )
            return

        self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        if self.path != "/api/adjust-inventory":
            if self.path == "/api/inventory":
                self.create_inventory()
                return
            if self.path == "/api/purchase-orders":
                self.create_purchase_order()
                return
            self.send_json({"error": "not found"}, 404)
            return

        if READ_ONLY:
            self.send_json({"ok": False, "error": "READ_ONLY 모드에서는 재고 조정이 불가능합니다."}, 403)
            return

        length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(length).decode("utf-8"))
        item_code = payload.get("item_code", "")
        delta = int(payload.get("delta", 0))
        reason = payload.get("reason", "")
        warehouse = payload.get("warehouse", "").strip()

        if warehouse not in WAREHOUSES:
            self.send_json({"ok": False, "error": "창고는 WH-A, WH-B, WH-C 중에서 선택해야 합니다."}, 400)
            return

        with get_conn() as con:
            row = con.execute("SELECT qty FROM inventory WHERE item_code = ?", (item_code,)).fetchone()
            if not row:
                self.send_json({"ok": False, "error": f"{item_code} 품목을 찾을 수 없습니다."}, 404)
                return

            old_qty = row["qty"]
            new_qty = old_qty + delta
            con.execute(
                "UPDATE inventory SET qty = ?, warehouse = ? WHERE item_code = ?",
                (new_qty, warehouse, item_code),
            )
            con.commit()

        detail = {
            "item_code": item_code,
            "delta": delta,
            "reason": reason,
            "old_qty": old_qty,
            "new_qty": new_qty,
            "warehouse": warehouse,
        }
        log_action("adjust_inventory_ui", detail)
        self.send_json({"ok": True, **detail})

    def do_PATCH(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path.startswith("/api/purchase-orders/"):
            po_id = path.rsplit("/", 1)[-1]
            self.update_purchase_order(po_id)
            return

        self.send_json({"error": "not found"}, 404)

    def create_inventory(self):
        if READ_ONLY:
            self.send_json({"ok": False, "error": "READ_ONLY 모드에서는 품목 등록이 불가능합니다."}, 403)
            return

        length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(length).decode("utf-8"))
        item_code = payload.get("item_code", "").strip()
        item_name = payload.get("item_name", "").strip()
        warehouse = payload.get("warehouse", "").strip()

        try:
            qty = int(payload.get("qty", 0))
        except (TypeError, ValueError):
            self.send_json({"ok": False, "error": "수량은 숫자로 입력해야 합니다."}, 400)
            return

        if not item_code or not item_name or not warehouse:
            self.send_json({"ok": False, "error": "품목 코드, 품목명, 창고는 필수입니다."}, 400)
            return

        if warehouse not in WAREHOUSES:
            self.send_json({"ok": False, "error": "창고는 WH-A, WH-B, WH-C 중에서 선택해야 합니다."}, 400)
            return

        try:
            with get_conn() as con:
                con.execute(
                    """
                    INSERT INTO inventory(item_code, item_name, qty, warehouse)
                    VALUES (?, ?, ?, ?)
                    """,
                    (item_code, item_name, qty, warehouse),
                )
                con.commit()
        except sqlite3.IntegrityError:
            self.send_json({"ok": False, "error": f"{item_code} 품목은 이미 등록되어 있습니다."}, 409)
            return

        detail = {
            "item_code": item_code,
            "item_name": item_name,
            "qty": qty,
            "warehouse": warehouse,
        }
        log_action("create_inventory_ui", detail)
        self.send_json({"ok": True, **detail}, 201)

    def validate_purchase_order_payload(self, payload):
        vendor = payload.get("vendor", "").strip()
        item_code = payload.get("item_code", "").strip()
        status = payload.get("status", "").strip()

        try:
            qty = int(payload.get("qty", 0))
        except (TypeError, ValueError):
            return None, "수량은 숫자로 입력해야 합니다."

        if not vendor or not item_code or not status:
            return None, "거래처, 품목, 상태는 필수입니다."

        if qty <= 0:
            return None, "발주 수량은 1 이상이어야 합니다."

        if status not in PO_STATUSES:
            return None, "상태는 APPROVED 또는 PENDING 중에서 선택해야 합니다."

        item = one("SELECT item_code FROM inventory WHERE item_code = ?", (item_code,))
        if not item:
            return None, f"{item_code} 품목은 재고 목록에 없습니다."

        return {
            "vendor": vendor,
            "item_code": item_code,
            "qty": qty,
            "status": status,
        }, None

    def create_purchase_order(self):
        if READ_ONLY:
            self.send_json({"ok": False, "error": "READ_ONLY 모드에서는 발주 등록이 불가능합니다."}, 403)
            return

        length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(length).decode("utf-8"))
        detail, error = self.validate_purchase_order_payload(payload)
        if error:
            self.send_json({"ok": False, "error": error}, 400)
            return

        with get_conn() as con:
            cur = con.execute(
                """
                INSERT INTO purchase_orders(vendor, item_code, qty, status)
                VALUES (?, ?, ?, ?)
                """,
                (detail["vendor"], detail["item_code"], detail["qty"], detail["status"]),
            )
            con.commit()
            detail["po_id"] = cur.lastrowid

        log_action("create_purchase_order_ui", detail)
        self.send_json({"ok": True, **detail}, 201)

    def update_purchase_order(self, po_id):
        if READ_ONLY:
            self.send_json({"ok": False, "error": "READ_ONLY 모드에서는 발주 수정이 불가능합니다."}, 403)
            return

        try:
            po_id_int = int(po_id)
        except ValueError:
            self.send_json({"ok": False, "error": "PO 번호가 올바르지 않습니다."}, 400)
            return

        length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(length).decode("utf-8"))
        detail, error = self.validate_purchase_order_payload(payload)
        if error:
            self.send_json({"ok": False, "error": error}, 400)
            return

        with get_conn() as con:
            existing = con.execute("SELECT po_id FROM purchase_orders WHERE po_id = ?", (po_id_int,)).fetchone()
            if not existing:
                self.send_json({"ok": False, "error": f"PO {po_id_int} 발주를 찾을 수 없습니다."}, 404)
                return

            con.execute(
                """
                UPDATE purchase_orders
                SET vendor = ?, item_code = ?, qty = ?, status = ?
                WHERE po_id = ?
                """,
                (detail["vendor"], detail["item_code"], detail["qty"], detail["status"], po_id_int),
            )
            con.commit()

        detail["po_id"] = po_id_int
        log_action("update_purchase_order_ui", detail)
        self.send_json({"ok": True, **detail})

    def log_message(self, format, *args):
        return


if __name__ == "__main__":
    print(f"ERP UI: http://{HOST}:{PORT}")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
