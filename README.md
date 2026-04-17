# Legacy ERP MCP Lab

SQLite 기반의 간단한 ERP 샘플 DB를 만들고, 웹 UI와 MCP 서버에서 같은 DB를 조회/수정하는 실습용 프로젝트입니다.

## Concept

이 프로젝트는 레거시 ERP 데이터를 AI/MCP와 웹 화면에서 동시에 다루는 구조를 작게 흉내낸 실습 환경입니다.

핵심 아이디어는 하나의 DB를 두 가지 입구로 접근하는 것입니다.

```text
                 ┌──────────────┐
                 │   front/     │
                 │ Web Browser  │
                 └──────┬───────┘
                        │ HTTP
                        ▼
                 ┌──────────────┐
                 │   back/      │
                 │ Web API      │
                 └──────┬───────┘
                        │ sqlite3
                        ▼
                 ┌──────────────┐
                 │ back/erp.db  │
                 │ ERP DB       │
                 └──────▲───────┘
                        │ sqlite3
                 ┌──────┴───────┐
                 │    mcp/      │
                 │ MCP Server   │
                 └──────────────┘
```

### Frontend

`front/`는 사용자가 브라우저에서 보는 화면입니다.

- `index.html`: 화면에 어떤 영역이 있는지 정의합니다.
- `styles.css`: 색상, 레이아웃, 카드, 그래프, 모달 스타일을 정의합니다.
- `app.js`: API를 호출하고 화면 데이터를 갱신합니다.

프론트엔드는 DB에 직접 접속하지 않습니다. 항상 `back/web_ui.py`가 제공하는 API를 호출합니다.

### Backend

`back/web_ui.py`는 두 가지 일을 합니다.

1. `front/` 안의 HTML/CSS/JS 파일을 브라우저로 내려줍니다.
2. 재고/발주 데이터를 조회하거나 수정하는 REST API를 제공합니다.

즉, 웹 UI를 띄우는 서버이면서 DB 접근을 담당하는 API 서버입니다.

### Database

`back/erp.db`는 SQLite 파일 DB입니다.

현재 주요 테이블은 다음과 같습니다.

- `inventory`: 품목별 재고와 창고 정보
- `purchase_orders`: 업체별 발주 정보
- `audit_logs`: 재고/발주 변경 로그

SQLite는 별도 DB 서버를 띄우지 않아도 파일 하나로 동작합니다. 그래서 실습이나 프로토타입에는 가볍고 편합니다.

### MCP Server

`mcp/server.py`는 AI 도구나 MCP 클라이언트가 ERP DB를 조회/수정할 수 있게 열어주는 서버입니다.

웹 UI는 사람이 보는 화면이고, MCP 서버는 AI 에이전트가 호출하는 도구 모음이라고 보면 됩니다.

예를 들어 AI 클라이언트가 `find_inventory("ITEM-001")`를 호출하면 MCP 서버가 `back/erp.db`를 조회해서 재고 정보를 돌려줍니다.

### Why Split front/back/mcp?

처음에는 한 파일에 HTML, CSS, JS, API 코드가 모두 들어가 있어 빠르게 만들기 좋았습니다. 하지만 기능이 늘어나면 다음 문제가 생깁니다.

- UI 스타일을 바꾸려는데 Python 파일까지 봐야 합니다.
- API 로직과 화면 로직이 섞여 읽기 어렵습니다.
- MCP 서버와 웹 서버의 역할이 헷갈립니다.

그래서 지금은 역할별로 나누었습니다.

```text
front/  = 화면
back/   = 웹 서버, API, DB
mcp/    = AI/MCP 연결
```

이 구조로 나누면 “어디를 고쳐야 하는지”가 훨씬 명확해집니다.

## Directory Structure

```text
legacy_erp_mcp/
  front/
    index.html      # 웹 화면 구조
    styles.css      # 웹 UI 스타일
    app.js          # 웹 UI 동작과 API 호출

  back/
    web_ui.py       # 웹 서버, REST API, front 파일 서빙
    init_db.py      # SQLite DB 초기화 스크립트
    erp.db          # ERP 샘플 DB

  mcp/
    server.py       # FastMCP 서버
    test_client.py  # MCP 테스트 클라이언트
```

웹 UI는 별도 프론트 서버를 띄우지 않습니다. `back/web_ui.py`가 API 서버이면서 `front/index.html`, `front/styles.css`, `front/app.js`를 함께 서빙합니다.

## Quickstart

### 1. Project Root로 이동

```bash
cd /home/kosa/legacy_erp_mcp
```

### 2. 웹 UI 서버 실행

```bash
.venv/bin/python back/web_ui.py
```

브라우저에서 접속합니다.

```text
http://127.0.0.1:8000
```

### 3. 읽기 전용 모드로 실행

재고/발주 수정 없이 조회만 하고 싶으면 `READ_ONLY=true`로 실행합니다.

```bash
READ_ONLY=true .venv/bin/python back/web_ui.py
```

## Web UI Features

웹 UI에서 할 수 있는 일:

- 재고 현황 요약 확인
- 업체별 ITEM 신청 수량 그래프 확인
- 창고별 재고 수량 그래프 확인
- 주문 수량이 재고보다 많은 ITEM에 대한 재고 ALERT 확인
- 재고 목록 검색, 창고 필터, 페이징
- 품목 등록
- 재고 수량/창고 조정
- 발주 목록 검색, 상태 필터
- 발주 등록
- 발주 수정

## Database

현재 DB 파일 위치:

```text
back/erp.db
```

SQLite CLI로 접속:

```bash
sqlite3 back/erp.db
```

테이블 확인:

```sql
.tables
```

재고 조회:

```sql
SELECT * FROM inventory;
```

발주 조회:

```sql
SELECT * FROM purchase_orders;
```

감사 로그 조회:

```sql
SELECT * FROM audit_logs;
```

터미널에서 한 줄로 조회:

```bash
sqlite3 back/erp.db "SELECT * FROM inventory;"
```

## Reset Sample DB

샘플 DB를 초기 상태로 되돌리려면:

```bash
.venv/bin/python back/init_db.py
```

주의: 이 명령은 `inventory`, `purchase_orders`, `audit_logs` 데이터를 지우고 샘플 데이터를 다시 넣습니다.

초기 샘플 데이터:

- `ITEM-001` 모터, 수량 120, `WH-A`
- `ITEM-002` 센서, 수량 8, `WH-A`
- `ITEM-003` 제어보드, 수량 35, `WH-B`
- `APPROVED`, `PENDING` 상태의 샘플 발주

## MCP Server

MCP 서버 실행:

```bash
.venv/bin/python mcp/server.py
```

MCP 서버도 기본적으로 같은 DB를 봅니다.

```text
back/erp.db
```

MCP 클라이언트 설정 예시:

```json
{
  "mcpServers": {
    "legacy-erp-bridge": {
      "command": "/home/kosa/legacy_erp_mcp/.venv/bin/python",
      "args": ["/home/kosa/legacy_erp_mcp/mcp/server.py"],
      "env": {
        "ERP_DB_PATH": "/home/kosa/legacy_erp_mcp/back/erp.db",
        "READ_ONLY": "true"
      }
    }
  }
}
```

## MCP Tools

현재 MCP 서버에는 다음 tool이 있습니다.

- `find_inventory(item_code)`
- `list_low_stock(threshold)`
- `find_purchase_orders(status)`
- `adjust_inventory(item_code, delta, reason)`

## MCP Test Client

MCP 서버 동작을 테스트하려면:

```bash
.venv/bin/python mcp/test_client.py
```

`test_client.py`는 기본값으로 `READ_ONLY=true`를 사용합니다. 그래서 `adjust_inventory` 호출까지 테스트하더라도 실제 재고 수량은 바뀌지 않고, 수정 차단 응답이 정상적으로 오는지 확인합니다.

실제로 재고 조정까지 테스트하고 싶으면 아래처럼 실행합니다.

```bash
READ_ONLY=false .venv/bin/python mcp/test_client.py
```

## Environment Variables

### Web UI

```bash
WEB_UI_HOST=127.0.0.1
WEB_UI_PORT=8000
ERP_DB_PATH=/home/kosa/legacy_erp_mcp/back/erp.db
READ_ONLY=false
```

예시:

```bash
WEB_UI_PORT=8080 READ_ONLY=true .venv/bin/python back/web_ui.py
```

### MCP Server

```bash
ERP_DB_PATH=/home/kosa/legacy_erp_mcp/back/erp.db
READ_ONLY=true
```

예시:

```bash
READ_ONLY=true .venv/bin/python mcp/server.py
```

## API Quick Reference

웹 UI 서버가 제공하는 주요 API:

```text
GET    /api/summary
GET    /api/inventory/{item_code}
POST   /api/inventory
POST   /api/adjust-inventory
GET    /api/purchase-orders
GET    /api/purchase-orders?status=APPROVED
GET    /api/purchase-orders?status=PENDING
POST   /api/purchase-orders
PATCH  /api/purchase-orders/{po_id}
```

## Development Notes

- HTML/CSS/JS는 `front/`에서 수정합니다.
- API와 DB 로직은 `back/web_ui.py`에서 수정합니다.
- MCP tool은 `mcp/server.py`에서 수정합니다.
- DB 스키마와 샘플 데이터는 `back/init_db.py`에서 관리합니다.
- 웹 서버 실행 중에도 `front/styles.css`와 `front/app.js` 변경은 새로고침하면 반영됩니다.
