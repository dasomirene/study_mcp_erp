const asJson = (value) => JSON.stringify(value, null, 2);
    const WAREHOUSES = ["WH-A", "WH-B", "WH-C"];
    let inventoryCache = [];
    let lowStockCache = [];
    let purchaseOrderCache = [];
    let currentReadOnly = false;
    let inventoryPage = 1;
    let purchaseOrderPage = 1;
    const listPageSize = 5;

    async function api(path, options) {
      const res = await fetch(path, options);
      const data = await res.json();
      if (!res.ok) throw data;
      return data;
    }

    function escapeHtml(value) {
      return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
    }

    function tableCell(value) {
      const safeValue = escapeHtml(value);
      return `<td title="${safeValue}">${safeValue}</td>`;
    }

    function skeletonRows(rowCount, columnCount) {
      return Array.from({ length: rowCount }, (_, rowIndex) => `
        <tr class="skeleton-row">
          ${Array.from({ length: columnCount }, (_, columnIndex) => `
            <td><span class="skeleton-bar skeleton-${(rowIndex + columnIndex) % 3}"></span></td>
          `).join("")}
        </tr>
      `).join("");
    }

    function renderInventory(items) {
      document.getElementById("inventoryRows").innerHTML = items
        .map((item) => `
          <tr class="clickable ${item.qty <= 10 ? "low" : ""}" onclick="openAdjustModal('${encodeURIComponent(item.item_code)}')">
            ${tableCell(item.item_code)}
            ${tableCell(item.item_name)}
            ${tableCell(item.qty)}
            ${tableCell(item.warehouse)}
          </tr>
        `)
        .join("") + skeletonRows(listPageSize - items.length, 4);
    }

    function pageWindow(current, pageCount) {
      if (pageCount <= 3) return Array.from({ length: pageCount }, (_, index) => index + 1);

      let start = Math.max(1, current - 1);
      let end = Math.min(pageCount, start + 2);
      start = Math.max(1, end - 2);

      const pages = Array.from({ length: end - start + 1 }, (_, index) => start + index);
      if (start > 1) pages.unshift("gap");
      if (end < pageCount) pages.push("gap");
      return pages;
    }

    function renderPager(targetId, current, pageCount, onPage) {
      const target = document.getElementById(targetId);
      const safePageCount = Math.max(1, pageCount);
      const safeCurrent = Math.min(Math.max(current, 1), safePageCount);
      const pages = pageWindow(safeCurrent, safePageCount);

      target.innerHTML = `
        <div class="pager-side">
          <button class="ghost pager-arrow double" onclick="${onPage}(1)" ${safeCurrent <= 1 ? "disabled" : ""} aria-label="첫 페이지">‹‹</button>
          <button class="ghost pager-arrow" onclick="${onPage}(${safeCurrent - 1})" ${safeCurrent <= 1 ? "disabled" : ""} aria-label="이전 페이지">‹</button>
        </div>
        <div class="pager-center">
          <div class="page-dots">
            ${pages.map((page) => page === "gap"
              ? `<span class="page-gap">...</span>`
              : `<button class="ghost page-chip ${page === safeCurrent ? "active" : ""}" onclick="${onPage}(${page})">${page}</button>`
            ).join("")}
          </div>
        </div>
        <div class="pager-side end">
          <button class="ghost pager-arrow" onclick="${onPage}(${safeCurrent + 1})" ${safeCurrent >= safePageCount ? "disabled" : ""} aria-label="다음 페이지">›</button>
          <button class="ghost pager-arrow double" onclick="${onPage}(${safePageCount})" ${safeCurrent >= safePageCount ? "disabled" : ""} aria-label="마지막 페이지">››</button>
        </div>
      `;
    }

    function renderVendorChart(purchaseOrders) {
      const target = document.getElementById("vendorChart");
      if (!purchaseOrders.length) {
        target.innerHTML = `<div class="chart-empty">발주 데이터가 없습니다.</div>`;
        return;
      }

      const grouped = new Map();
      purchaseOrders.forEach((po) => {
        if (!grouped.has(po.vendor)) {
          grouped.set(po.vendor, { vendor: po.vendor, APPROVED: 0, PENDING: 0, total: 0 });
        }
        const row = grouped.get(po.vendor);
        row[po.status] = (row[po.status] || 0) + po.qty;
        row.total += po.qty;
      });

      const rows = [...grouped.values()].sort((a, b) => b.total - a.total).slice(0, 3);
      const maxTotal = Math.max(...rows.map((row) => row.total), 1);
      target.innerHTML = rows.map((row) => {
        const totalWidth = (row.total / maxTotal) * 100;
        const approvedWidth = row.total ? (row.APPROVED / row.total) * totalWidth : 0;
        const pendingWidth = row.total ? (row.PENDING / row.total) * totalWidth : 0;
        return `
          <div class="chart-row">
            <span>${escapeHtml(row.vendor)}</span>
            <div class="chart-bar">
              <div class="bar-part bar-approved" style="width:${approvedWidth}%"></div>
              <div class="bar-part bar-pending" style="width:${pendingWidth}%"></div>
            </div>
            <strong>${escapeHtml(row.total)}</strong>
          </div>
        `;
      }).join("");
    }

    function renderWarehouseQtyChart(items) {
      const target = document.getElementById("warehouseQtyChart");
      if (!items.length) {
        target.innerHTML = `<div class="chart-empty">재고 데이터가 없습니다.</div>`;
        return;
      }

      const grouped = new Map();
      items.forEach((item) => {
        if (!grouped.has(item.warehouse)) {
          grouped.set(item.warehouse, { warehouse: item.warehouse, qty: 0, itemCount: 0 });
        }
        const row = grouped.get(item.warehouse);
        row.qty += item.qty;
        row.itemCount += 1;
      });

      const rows = [...grouped.values()].sort((a, b) => b.qty - a.qty);
      const maxQty = Math.max(...rows.map((row) => row.qty), 1);
      target.innerHTML = rows
        .map((row) => `
          <div class="chart-row">
            <span>${escapeHtml(row.warehouse)}</span>
            <div class="chart-bar">
              <div class="bar-part bar-warehouse" style="width:${(row.qty / maxQty) * 100}%"></div>
            </div>
            <strong>${escapeHtml(row.qty)} · ${escapeHtml(row.itemCount)}품목</strong>
          </div>
        `)
        .join("");
    }

    function renderStockAlerts(items, purchaseOrders) {
      const panel = document.getElementById("stockAlertPanel");
      const count = document.getElementById("stockAlertCount");
      const list = document.getElementById("stockAlertList");
      const stockByItem = new Map(items.map((item) => [item.item_code, item]));
      const ordersByItem = new Map();

      purchaseOrders.forEach((po) => {
        if (!ordersByItem.has(po.item_code)) {
          ordersByItem.set(po.item_code, {
            item_code: po.item_code,
            approved: 0,
            pending: 0,
            total: 0,
            vendors: new Set(),
          });
        }
        const row = ordersByItem.get(po.item_code);
        if (po.status === "APPROVED") row.approved += po.qty;
        if (po.status === "PENDING") row.pending += po.qty;
        row.total += po.qty;
        row.vendors.add(po.vendor);
      });

      const alerts = [...ordersByItem.values()]
        .map((order) => {
          const stock = stockByItem.get(order.item_code);
          const stockQty = stock ? stock.qty : 0;
          return {
            ...order,
            item_name: stock?.item_name || "미등록 품목",
            stockQty,
            shortage: order.total - stockQty,
          };
        })
        .filter((row) => row.shortage > 0)
        .sort((a, b) => b.shortage - a.shortage);

      if (!alerts.length) {
        panel.hidden = true;
        list.innerHTML = "";
        return;
      }

      panel.hidden = false;
      count.textContent = `${alerts.length}건`;
      list.innerHTML = alerts.map((alert) => `
        <div class="alert-item">
          <strong>${escapeHtml(alert.item_code)}</strong>
          <div>
            ${escapeHtml(alert.item_name)}
            <small>재고 ${escapeHtml(alert.stockQty)} / 주문 ${escapeHtml(alert.total)} · 승인 ${escapeHtml(alert.approved)} · 대기 ${escapeHtml(alert.pending)} · 업체 ${escapeHtml(alert.vendors.size)}</small>
          </div>
          <span class="alert-shortage">부족 ${escapeHtml(alert.shortage)}</span>
        </div>
      `).join("");
    }

    function itemOptions(selected = "") {
      return inventoryCache.map((item) => {
        const value = escapeHtml(item.item_code);
        const label = escapeHtml(`${item.item_code} - ${item.item_name}`);
        const isSelected = item.item_code === selected ? " selected" : "";
        return `<option value="${value}"${isSelected}>${label}</option>`;
      }).join("");
    }

    function refreshItemSelects() {
      document.getElementById("newPoItem").innerHTML = itemOptions();
      document.getElementById("editPoItem").innerHTML = itemOptions();
    }

    function updateWarehouseFilter(items) {
      const select = document.getElementById("warehouseFilter");
      const current = select.value;
      const warehouses = [...new Set(items.map((item) => item.warehouse))].sort();
      select.innerHTML = `<option value="">전체 창고</option>${
        warehouses.map((warehouse) => `<option value="${escapeHtml(warehouse)}">${escapeHtml(warehouse)}</option>`).join("")
      }`;
      if (warehouses.includes(current)) select.value = current;
    }

    function applyInventoryFilters() {
      const keyword = document.getElementById("inventorySearch").value.trim().toLowerCase();
      const warehouse = document.getElementById("warehouseFilter").value;
      const filtered = inventoryCache.filter((item) => {
        const text = `${item.item_code} ${item.item_name}`.toLowerCase();
        const matchesKeyword = !keyword || text.includes(keyword);
        const matchesWarehouse = !warehouse || item.warehouse === warehouse;
        return matchesKeyword && matchesWarehouse;
      });

      const pageCount = Math.max(1, Math.ceil(filtered.length / listPageSize));
      inventoryPage = Math.max(1, Math.min(inventoryPage, pageCount));
      const start = (inventoryPage - 1) * listPageSize;
      renderInventory(filtered.slice(start, start + listPageSize));
      renderPager("inventoryPager", inventoryPage, pageCount, "setInventoryPage");
    }

    function resetInventoryPage() {
      inventoryPage = 1;
      applyInventoryFilters();
    }

    function resetInventoryFilters() {
      document.getElementById("inventorySearch").value = "";
      document.getElementById("warehouseFilter").value = "";
      resetInventoryPage();
    }

    function setInventoryPage(page) {
      inventoryPage = page;
      applyInventoryFilters();
    }

    function showToast(title, message, tone = "") {
      const region = document.getElementById("toastRegion");
      const toast = document.createElement("div");
      toast.className = `toast ${tone}`;
      toast.innerHTML = `<strong>${title}</strong><span>${message}</span>`;
      region.appendChild(toast);
      setTimeout(() => toast.remove(), 4200);
    }

    function lowStockMessage(items) {
      if (!items.length) return "현재 기준 수량 10 이하 품목이 없습니다.";
      return items.map((item) => `${item.item_code} ${item.item_name} ${item.qty}개`).join(", ");
    }

    async function loadAll() {
      const data = await api("/api/summary");
      inventoryCache = data.inventory;
      lowStockCache = data.low_stock;
      currentReadOnly = data.read_only;
      document.getElementById("inventoryCount").textContent = data.inventory.length;
      document.getElementById("lowCount").textContent = data.low_stock.length;
      document.getElementById("poCount").textContent = data.approved_purchase_orders.length;

      const mode = document.getElementById("mode");
      mode.textContent = data.read_only ? "READ_ONLY" : "수정 가능";
      mode.className = data.read_only ? "status" : "status readwrite";
      document.getElementById("adjustButton").disabled = data.read_only;
      document.getElementById("createButton").disabled = data.read_only;
      document.getElementById("createPoButton").disabled = data.read_only;
      document.getElementById("editPoButton").disabled = data.read_only;

      updateWarehouseFilter(data.inventory);
      refreshItemSelects();
      renderVendorChart(data.purchase_orders || []);
      renderWarehouseQtyChart(data.inventory);
      renderStockAlerts(data.inventory, data.purchase_orders || []);
      applyInventoryFilters();

      await loadPurchaseOrders();
    }

    function renderPurchaseOrders(items) {
      purchaseOrderCache = items;
      purchaseOrderPage = 1;
      applyPurchaseOrderFilters();
    }

    function applyPurchaseOrderFilters() {
      const keyword = document.getElementById("poSearch").value.trim().toLowerCase();
      const status = document.getElementById("statusFilter").value;
      const filtered = purchaseOrderCache.filter((po) => {
        const text = `${po.vendor} ${po.item_code}`.toLowerCase();
        const matchesKeyword = !keyword || text.includes(keyword);
        const matchesStatus = !status || po.status === status;
        return matchesKeyword && matchesStatus;
      });

      const pageCount = Math.max(1, Math.ceil(filtered.length / listPageSize));
      purchaseOrderPage = Math.max(1, Math.min(purchaseOrderPage, pageCount));
      const start = (purchaseOrderPage - 1) * listPageSize;
      renderPurchaseOrderRows(filtered.slice(start, start + listPageSize));
      renderPager("purchaseOrderPager", purchaseOrderPage, pageCount, "setPurchaseOrderPage");
    }

    function renderPurchaseOrderRows(items) {
      document.getElementById("poRows").innerHTML = items
        .map((po) => `
          <tr class="clickable" onclick="openEditPoModal(${po.po_id})">
            ${tableCell(po.po_id)}
            ${tableCell(po.vendor)}
            ${tableCell(po.item_code)}
            ${tableCell(po.qty)}
            ${tableCell(po.status)}
          </tr>
        `)
        .join("") + skeletonRows(listPageSize - items.length, 5);
    }

    function setPurchaseOrderPage(page) {
      purchaseOrderPage = page;
      applyPurchaseOrderFilters();
    }

    function resetPurchaseOrderPage() {
      purchaseOrderPage = 1;
      applyPurchaseOrderFilters();
    }

    function resetPurchaseOrderFilters() {
      document.getElementById("poSearch").value = "";
      document.getElementById("statusFilter").value = "";
      resetPurchaseOrderPage();
    }

    function openCreateModal() {
      document.getElementById("createResult").textContent = currentReadOnly
        ? "READ_ONLY 모드에서는 등록할 수 없습니다."
        : "새 품목 정보를 입력하세요.";
      document.getElementById("newWarehouse").value = "WH-A";
      document.getElementById("createModal").hidden = false;
    }

    function openAdjustModal(encodedItemCode) {
      const itemCode = decodeURIComponent(encodedItemCode);
      const item = inventoryCache.find((entry) => entry.item_code === itemCode);
      if (!item) return;

      document.getElementById("adjustCode").value = item.item_code;
      document.getElementById("adjustName").value = item.item_name;
      document.getElementById("currentQty").value = item.qty;
      document.getElementById("adjustWarehouse").value = item.warehouse;
      document.getElementById("delta").value = 1;
      document.getElementById("reason").value = "목록에서 재고 조정";
      document.getElementById("adjustResult").textContent = currentReadOnly
        ? "READ_ONLY 모드에서는 조정할 수 없습니다."
        : "증감 수량과 사유를 입력하세요.";
      document.getElementById("adjustModal").hidden = false;
    }

    function closeCreateModal() {
      document.getElementById("createModal").hidden = true;
    }

    function closeAdjustModal() {
      document.getElementById("adjustModal").hidden = true;
    }

    function openCreatePoModal() {
      refreshItemSelects();
      document.getElementById("newPoStatus").value = document.getElementById("statusFilter").value || "APPROVED";
      document.getElementById("createPoResult").textContent = currentReadOnly
        ? "READ_ONLY 모드에서는 등록할 수 없습니다."
        : "발주 정보를 입력하세요.";
      document.getElementById("createPoModal").hidden = false;
    }

    function closeCreatePoModal() {
      document.getElementById("createPoModal").hidden = true;
    }

    function openEditPoModal(poId) {
      const po = purchaseOrderCache.find((entry) => entry.po_id === poId);
      if (!po) return;

      refreshItemSelects();
      document.getElementById("editPoId").value = po.po_id;
      document.getElementById("editPoVendor").value = po.vendor;
      document.getElementById("editPoItem").innerHTML = itemOptions(po.item_code);
      document.getElementById("editPoQty").value = po.qty;
      document.getElementById("editPoStatus").value = po.status;
      document.getElementById("editPoResult").textContent = currentReadOnly
        ? "READ_ONLY 모드에서는 수정할 수 없습니다."
        : "발주 내용을 수정하세요.";
      document.getElementById("editPoModal").hidden = false;
    }

    function closeEditPoModal() {
      document.getElementById("editPoModal").hidden = true;
    }

    async function createInventory() {
      try {
        const payload = {
          item_code: document.getElementById("newItemCode").value.trim(),
          item_name: document.getElementById("newItemName").value.trim(),
          qty: Number(document.getElementById("newQty").value),
          warehouse: document.getElementById("newWarehouse").value
        };
        const data = await api("/api/inventory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        document.getElementById("createResult").textContent = `${data.item_code} 품목을 등록했습니다.`;
        showToast("품목 등록", `${data.item_code} 품목을 등록했습니다.`, "success");
        await loadAll();
        closeCreateModal();
      } catch (error) {
        document.getElementById("createResult").textContent = asJson(error);
      }
    }

    async function loadPurchaseOrders() {
      const data = await api("/api/purchase-orders");
      renderPurchaseOrders(data);
    }

    function applyStatusFilter() {
      purchaseOrderPage = 1;
      applyPurchaseOrderFilters();
    }

    async function createPurchaseOrder() {
      try {
        const payload = {
          vendor: document.getElementById("newPoVendor").value.trim(),
          item_code: document.getElementById("newPoItem").value,
          qty: Number(document.getElementById("newPoQty").value),
          status: document.getElementById("newPoStatus").value
        };
        const data = await api("/api/purchase-orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        document.getElementById("createPoResult").textContent = `PO ${data.po_id} 발주를 등록했습니다.`;
        showToast("발주 등록", `PO ${data.po_id} 발주를 등록했습니다.`, "success");
        await loadAll();
        closeCreatePoModal();
      } catch (error) {
        document.getElementById("createPoResult").textContent = asJson(error);
      }
    }

    async function updatePurchaseOrder() {
      try {
        const poId = document.getElementById("editPoId").value;
        const payload = {
          vendor: document.getElementById("editPoVendor").value.trim(),
          item_code: document.getElementById("editPoItem").value,
          qty: Number(document.getElementById("editPoQty").value),
          status: document.getElementById("editPoStatus").value
        };
        const data = await api(`/api/purchase-orders/${encodeURIComponent(poId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        document.getElementById("editPoResult").textContent = `PO ${data.po_id} 발주를 수정했습니다.`;
        showToast("발주 수정", `PO ${data.po_id} 발주를 수정했습니다.`, "success");
        await loadAll();
        closeEditPoModal();
      } catch (error) {
        document.getElementById("editPoResult").textContent = asJson(error);
      }
    }

    async function adjustInventory() {
      try {
        const payload = {
          item_code: document.getElementById("adjustCode").value.trim(),
          delta: Number(document.getElementById("delta").value),
          reason: document.getElementById("reason").value.trim(),
          warehouse: document.getElementById("adjustWarehouse").value
        };
        const data = await api("/api/adjust-inventory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        document.getElementById("adjustResult").textContent = `${data.item_code} 수량 ${data.old_qty} -> ${data.new_qty}`;
        showToast("재고 조정", `${data.item_code} 수량 ${data.old_qty} -> ${data.new_qty}`, "success");
        await loadAll();
        if (lowStockCache.length) {
          showToast(`저재고 ${lowStockCache.length}건`, lowStockMessage(lowStockCache), "warning");
        }
        closeAdjustModal();
      } catch (error) {
        document.getElementById("adjustResult").textContent = asJson(error);
      }
    }

    loadAll().catch((error) => {
      document.body.innerHTML = `<main><section><h1>오류</h1><pre>${asJson(error)}</pre></section></main>`;
    });
