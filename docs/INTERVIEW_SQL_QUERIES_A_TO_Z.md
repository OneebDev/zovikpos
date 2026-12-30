# ZovikPOS — Complete SQL Query Guide (A to Z) for Interview

All table and column names below match the exact PostgreSQL schema defined in `backend/prisma/schema.prisma`.
*(Note: PostgreSQL table names in Prisma are case-sensitive, so always wrap them in double quotes like `"Order"`, `"MenuItem"`, `"InventoryItem"`, etc.)*

---

## 1. Users, Staff & Customers (`"User"`)

### A. Get all users by role
```sql
SELECT id, name, email, role, "isActive", "createdAt"
FROM "User"
WHERE role = 'CUSTOMER'
ORDER BY "createdAt" DESC;
```

### B. Find blocked / inactive customers or staff
```sql
SELECT id, name, email, role, "isActive"
FROM "User"
WHERE "isActive" = false;
```

### C. Count users per role
```sql
SELECT role, COUNT(*) AS total_users
FROM "User"
GROUP BY role
ORDER BY total_users DESC;
```

### D. Find UIT students vs UIT staff/teachers
```sql
SELECT id, name, email,
  CASE
    WHEN email LIKE '%@students.uitu.edu.pk' THEN 'Student'
    WHEN email LIKE '%@uitu.edu.pk' THEN 'Staff / Teacher'
    ELSE 'Other'
  END AS user_type
FROM "User"
WHERE role = 'CUSTOMER';
```

---

## 2. Menu, Portions & Daily Limits (`"MenuItem"`)

### A. Get all active menu items with price & daily limit
```sql
SELECT id, name, category, unit, price, stock, "dailyLimit", "prepTime", "isActive"
FROM "MenuItem"
WHERE "isActive" = true
ORDER BY category, name;
```

### B. Find items sold today vs their daily limit
```sql
SELECT
  m.id,
  m.name,
  m.unit,
  m."dailyLimit",
  COALESCE(SUM(oi.quantity), 0) AS sold_today,
  CASE
    WHEN m."dailyLimit" IS NOT NULL THEN GREATEST(0, m."dailyLimit" - COALESCE(SUM(oi.quantity), 0))
    ELSE NULL
  END AS remaining_daily_limit
FROM "MenuItem" m
LEFT JOIN "OrderItem" oi ON oi."menuItemId" = m.id AND oi."prepStatus" != 'CANCELLED'
LEFT JOIN "Order" o ON o.id = oi."orderId"
  AND o."createdAt" >= CURRENT_DATE
  AND o.status NOT IN ('CANCELLED', 'REJECTED', 'PAYMENT_FAILED')
GROUP BY m.id, m.name, m.unit, m."dailyLimit"
ORDER BY m.name;
```

### C. Find dishes that have NO recipe mapped
```sql
SELECT m.id, m.name, m.category, m.price
FROM "MenuItem" m
LEFT JOIN "RecipeItem" r ON r."menuItemId" = m.id
WHERE r.id IS NULL AND m."isActive" = true;
```

---

## 3. Orders & Revenue (`"Order"`, `"OrderItem"`)

### A. Get today's orders
```sql
SELECT id, "orderNumber", status, "paymentMethod", "paymentStatus", "totalAmount", "createdAt"
FROM "Order"
WHERE "createdAt" >= CURRENT_DATE
ORDER BY "createdAt" DESC;
```

### B. Total revenue & order count by date range
```sql
SELECT
  DATE("createdAt") AS order_date,
  COUNT(*) AS total_orders,
  SUM("totalAmount") AS total_revenue
FROM "Order"
WHERE status IN ('PAID', 'PREPARING', 'READY', 'COMPLETED')
  AND "createdAt" >= CURRENT_DATE - INTERVAL '7 days'
GROUP BY DATE("createdAt")
ORDER BY order_date DESC;
```

### C. Revenue breakdown by Payment Method (COD vs Online)
```sql
SELECT
  "paymentMethod",
  COUNT(*) AS order_count,
  SUM("totalAmount") AS revenue
FROM "Order"
WHERE status NOT IN ('CANCELLED', 'REJECTED', 'PAYMENT_FAILED')
GROUP BY "paymentMethod"
ORDER BY revenue DESC;
```

### D. Top 10 best-selling menu items (by quantity & revenue)
```sql
SELECT
  m.name AS dish_name,
  m.unit,
  SUM(oi.quantity) AS total_qty_sold,
  SUM(oi.subtotal) AS total_revenue
FROM "OrderItem" oi
JOIN "MenuItem" m ON m.id = oi."menuItemId"
JOIN "Order" o ON o.id = oi."orderId"
WHERE oi."prepStatus" != 'CANCELLED'
  AND o.status NOT IN ('CANCELLED', 'REJECTED', 'PAYMENT_FAILED')
GROUP BY m.id, m.name, m.unit
ORDER BY total_qty_sold DESC
LIMIT 10;
```

### E. Orders with customer details & table number
```sql
SELECT
  o."orderNumber",
  o.status,
  o."totalAmount",
  u.name AS customer_name,
  u.email AS customer_email,
  t."tableNumber",
  o."createdAt"
FROM "Order" o
LEFT JOIN "User" u ON u.id = o."userId"
LEFT JOIN "Table" t ON t.id = o."tableId"
ORDER BY o."createdAt" DESC
LIMIT 25;
```

### F. Find highest-value order (Max Order)
```sql
SELECT "orderNumber", "totalAmount", status, "paymentMethod", "createdAt"
FROM "Order"
ORDER BY "totalAmount" DESC
LIMIT 1;
```

---

## 4. Inventory & Stock Management (`"InventoryItem"`)

### A. Find all Low Stock or Out-of-Stock items
```sql
SELECT id, name, category, "stockLevel", "minThreshold", unit, "costPrice"
FROM "InventoryItem"
WHERE "stockLevel" <= "minThreshold"
ORDER BY "stockLevel" ASC;
```

### B. Out-of-stock ingredients (`stockLevel <= 0`)
```sql
SELECT id, name, category, "stockLevel", unit
FROM "InventoryItem"
WHERE "stockLevel" <= 0;
```

### C. Total inventory valuation (Stock Value in PKR)
```sql
SELECT
  SUM("stockLevel" * "costPrice") AS total_inventory_value
FROM "InventoryItem"
WHERE "stockLevel" > 0;
```

### D. Inventory items with their supplier name
```sql
SELECT
  i.id,
  i.name AS item_name,
  i."stockLevel",
  i.unit,
  i."costPrice",
  s.name AS supplier_name
FROM "InventoryItem" i
LEFT JOIN "Supplier" s ON s.id = i."supplierId"
ORDER BY i.name;
```

---

## 5. Recipes & Food Cost Analysis (`"RecipeItem"`)

### A. View recipe ingredients for a specific dish
```sql
SELECT
  m.name AS dish_name,
  i.name AS ingredient_name,
  r.quantity AS qty_required,
  r.unit AS recipe_unit,
  i."stockLevel" AS in_stock,
  i.unit AS stock_unit,
  (r.quantity * i."costPrice") AS ingredient_cost
FROM "RecipeItem" r
JOIN "MenuItem" m ON m.id = r."menuItemId"
JOIN "InventoryItem" i ON i.id = r."inventoryItemId"
WHERE m.name ILIKE '%Grilled Cheese%';
```

### B. Calculate Recipe Cost vs Selling Price (Profit Margin) for all dishes
```sql
SELECT
  m.id,
  m.name AS dish_name,
  m.price AS selling_price,
  ROUND(COALESCE(SUM(r.quantity * i."costPrice"), 0)::numeric, 2) AS recipe_cost,
  ROUND((m.price - COALESCE(SUM(r.quantity * i."costPrice"), 0))::numeric, 2) AS gross_profit
FROM "MenuItem" m
JOIN "RecipeItem" r ON r."menuItemId" = m.id
JOIN "InventoryItem" i ON i.id = r."inventoryItemId"
GROUP BY m.id, m.name, m.price
ORDER BY gross_profit DESC;
```

---

## 6. Inventory Logs & Order Deductions (`"InventoryLog"`)

### A. All stock deductions for a specific order
```sql
SELECT
  il.id,
  o."orderNumber",
  i.name AS ingredient_name,
  il."changeQty",
  il."quantityBefore",
  il."quantityAfter",
  il.cost,
  il.type,
  il.reason,
  il."createdAt"
FROM "InventoryLog" il
JOIN "InventoryItem" i ON i.id = il."inventoryItemId"
LEFT JOIN "Order" o ON o.id = il."orderId"
WHERE o."orderNumber" = 'ORD-2026-180435'
ORDER BY il."createdAt" DESC;
```

### B. Filter logs by type (`USAGE`, `RESTOCK`, `ADJUSTMENT`, `WASTE`)
```sql
SELECT
  il.id,
  i.name AS ingredient_name,
  il.type,
  il."changeQty",
  il."quantityBefore",
  il."quantityAfter",
  il.reason,
  u.name AS performed_by,
  il."createdAt"
FROM "InventoryLog" il
JOIN "InventoryItem" i ON i.id = il."inventoryItemId"
LEFT JOIN "User" u ON u.id = il."userId"
WHERE il.type = 'USAGE'
ORDER BY il."createdAt" DESC
LIMIT 50;
```

### C. Total ingredient consumption today
```sql
SELECT
  i.name AS ingredient_name,
  i.unit,
  ABS(SUM(il."changeQty")) AS total_used_today,
  SUM(il.cost) AS total_cost_today
FROM "InventoryLog" il
JOIN "InventoryItem" i ON i.id = il."inventoryItemId"
WHERE il.type = 'USAGE'
  AND il."createdAt" >= CURRENT_DATE
GROUP BY i.id, i.name, i.unit
ORDER BY total_used_today DESC;
```

---

## 7. Batches & Expiry Tracking (`"InventoryReceivingItem"`)

### A. Find batches expiring in the next 7 days
```sql
SELECT
  iri.id,
  i.name AS ingredient_name,
  iri."batchNumber",
  iri."remainingQuantity",
  iri.unit,
  iri."expiryDate"
FROM "InventoryReceivingItem" iri
JOIN "InventoryItem" i ON i.id = iri."inventoryItemId"
WHERE iri."remainingQuantity" > 0
  AND iri."expiryDate" IS NOT NULL
  AND iri."expiryDate" <= CURRENT_DATE + INTERVAL '7 days'
ORDER BY iri."expiryDate" ASC;
```

### B. Already expired batches with remaining stock
```sql
SELECT
  i.name AS ingredient_name,
  iri."batchNumber",
  iri."remainingQuantity",
  iri."expiryDate"
FROM "InventoryReceivingItem" iri
JOIN "InventoryItem" i ON i.id = iri."inventoryItemId"
WHERE iri."remainingQuantity" > 0
  AND iri."expiryDate" < CURRENT_DATE;
```

---

## 8. Payments, Cancellations & Audit Logs

### A. Failed or Pending Payments
```sql
SELECT id, "orderId", method, amount, status, "createdAt"
FROM "Payment"
WHERE status IN ('PENDING', 'FAILED')
ORDER BY "createdAt" DESC;
```

### B. Item Cancellation Requests (Pending / Approved / Rejected)
```sql
SELECT
  icr.id,
  o."orderNumber",
  icr.status,
  icr.reason,
  icr."refundAmount",
  icr."createdAt"
FROM "ItemCancellationRequest" icr
JOIN "Order" o ON o.id = icr."orderId"
ORDER BY icr."createdAt" DESC;
```

### C. Recent Admin / Staff Audit Logs
```sql
SELECT
  a.id,
  u.name AS actor_name,
  u.role AS actor_role,
  a.action,
  a."entityType",
  a."entityId",
  a."createdAt"
FROM "AuditLog" a
LEFT JOIN "User" u ON u.id = a."userId"
ORDER BY a."createdAt" DESC
LIMIT 30;
```

---

## 9. Advanced Interview SQL Queries (CTEs, Window Functions, Subqueries)

### A. Rank Menu Items by Revenue within each Category (`RANK() OVER`)
```sql
SELECT
  m.category,
  m.name,
  SUM(oi.subtotal) AS revenue,
  RANK() OVER (PARTITION BY m.category ORDER BY SUM(oi.subtotal) DESC) AS category_rank
FROM "OrderItem" oi
JOIN "MenuItem" m ON m.id = oi."menuItemId"
JOIN "Order" o ON o.id = oi."orderId"
WHERE oi."prepStatus" != 'CANCELLED'
  AND o.status NOT IN ('CANCELLED', 'REJECTED', 'PAYMENT_FAILED')
GROUP BY m.category, m.id, m.name;
```

### B. Second Highest Priced Menu Item
```sql
SELECT DISTINCT price, name
FROM "MenuItem"
ORDER BY price DESC
LIMIT 1 OFFSET 1;
```

### C. Customers who placed more than 3 orders (`HAVING`)
```sql
SELECT
  u.id,
  u.name,
  u.email,
  COUNT(o.id) AS total_orders,
  SUM(o."totalAmount") AS total_spent
FROM "User" u
JOIN "Order" o ON o."userId" = u.id
WHERE o.status NOT IN ('CANCELLED', 'REJECTED', 'PAYMENT_FAILED')
GROUP BY u.id, u.name, u.email
HAVING COUNT(o.id) > 3
ORDER BY total_spent DESC;
```

### D. Peak Ordering Hours (Orders per Hour of Day)
```sql
SELECT
  EXTRACT(HOUR FROM "createdAt") AS hour_of_day,
  COUNT(*) AS order_count,
  SUM("totalAmount") AS hourly_revenue
FROM "Order"
WHERE status NOT IN ('CANCELLED', 'REJECTED', 'PAYMENT_FAILED')
GROUP BY EXTRACT(HOUR FROM "createdAt")
ORDER BY order_count DESC;
```
