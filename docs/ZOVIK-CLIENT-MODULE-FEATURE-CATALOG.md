# ZOVIK POS — Client-Facing Module & Feature Breakdown Catalog

**Document Type:** Modular SaaS Product Catalog & Capability Audit  
**Version:** 2.0.0 (Post-Audit Corrected Edition)  
**Target Audience:** Prospective Clients, Enterprise Evaluators, SaaS Product Managers, Business Analysts  
**Current System Classification:** Single-Tenant, Multi-Branch Web Application (SaaS Multi-Tenancy Proposed)  
**Prisma Model Count:** 26 Verified Models in Database Schema

---

## 1. Executive Product Overview

ZOVIK is an integrated Point of Sale (POS), Inventory Control, Kitchen Display, and Operational Analytics application built with a modern full-stack architecture:
- **Backend Core:** Node.js & Express REST API with PostgreSQL managed via Prisma ORM (26 models).
- **Frontend Architecture:** React (Vite) single-page application with Tailwind CSS and Lucide icons.
- **Real-Time Communication:** Socket.IO bidirectional event bus connecting Cashiers, Customers, and Kitchen stations.
- **Artificial Intelligence Engine:** Python FastAPI microservice providing Random Forest predictive models, backed by local Node.js deterministic fallbacks and in-process Tesseract OCR alongside Groq Multimodal Vision.

### Architectural State & Deployment Reality
> [!IMPORTANT]
> **Single-Tenant vs. Multi-Tenant Clarification:**  
> The current ZOVIK production codebase is deployed as a **single-tenant, multi-branch** system. Data isolation between distinct business organizations (`tenantId`) is **PROPOSED ARCHITECTURE** and not yet active in code. The system currently isolates records across physical locations belonging to a single organization using optional `branchId` foreign keys.

---

## 2. Product Structural Taxonomy

ZOVIK is structured into four distinct modular layers:

```mermaid
flowchart TD
    subgraph Layer1["1. Core Platform (Foundation)"]
        CP1["M09: User Auth & RBAC"]
        CP2["M14: Security, Session & Audit Engine"]
        CP3["M15: Multi-Branch Infrastructure (Single-Tenant)"]
    end

    subgraph Layer2["2. Reusable Business Management Modules"]
        BM1["M01: Cashier POS & Billing"]
        BM2["M04: Catalog, Product & Variant Management"]
        BM3["M07: Inventory, Stock & FIFO Lifecycle"]
        BM4["M08: Multi-Method Payment Settlement"]
        BM5["M10: Supplier Management & OCR Invoices"]
        BM6["M11: Operational Analytics & Reporting"]
    end

    subgraph Layer3["3. Industry-Specific Modules (Hospitality / F&B)"]
        IM1["M02: Contactless QR Dine-In Ordering"]
        IM2["M03: Waiter & Counter Ordering"]
        IM3["M05: Kitchen Display System (KDS)"]
        IM4["M06: Table & Floorplan Management"]
        IM5["M12: AI Kitchen ETA & Demand Forecasting"]
    end

    subgraph Layer4["4. Optional Add-ons & Future Roadmap"]
        AO1["M13: Customer Loyalty & CRM (Proposed)"]
        AO2["M16: Omnichannel & Open API Gateway (Proposed)"]
        AO3["Retail & Supermarket Hardware Connectors (Proposed)"]
        AO4["Healthcare & Batch Expiry Tracking (Proposed)"]
    end

    Layer1 --> Layer2
    Layer2 --> Layer3
    Layer2 --> Layer4
```

---

## 3. Comprehensive 16-Module Feature Breakdown & Verification

The status of each capability is rigorously classified based on actual code verification:
- **IMPLEMENTED & VERIFIED:** Verified in controller, frontend UI, database schema, and operational routing.
- **PARTIALLY IMPLEMENTED:** Code exists but lacks full functional closure, end-to-end routing, or full persistence.
- **PROPOSED / ROADMAP:** Architectural design concept; no active production implementation exists.

---

### Module 01: Cashier POS & Express Billing
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** Cashiers, Counter Clerks, Store Managers
* **Verification Evidence:**
  * Frontend: [`frontend/src/components/VendorDashboard.jsx`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/components/VendorDashboard.jsx)
  * Backend Controller: [`backend/src/controllers/orderController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/orderController.js) (methods: `createOrder`, `getAllOrders`, `getOrderById`, `updateOrderStatus`)
  * Database Models: `Order`, `OrderItem`, `Payment`, `OrderStatusHistory`
* **Verified Features:**
  - Fast category-filtered menu grid and text search.
  - Multi-variant item selection with real-time price adjustment.
  - Dine-in, Takeaway, and Express counter order categorization.
  - Order review drawer with line-item quantity modification and item deletion.
  - Grouped table billing summary aggregating multiple order rounds for a single table session.
  - Receipt preview and thermal printable invoice generation.
* **Known Limitations:**
  - No hardware ESC/POS raw printer driver (relies on browser `window.print()`).
  - No direct cash drawer kick-pulse integration.
  - Barcode scanning works via standard keyboard wedge only; no dedicated scanner API.

---

### Module 02: Contactless QR Table Dine-In Ordering
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** Restaurant Diners, Cafeteria Patrons
* **Verification Evidence:**
  * Frontend: [`frontend/src/components/CustomerDashboard.jsx`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/components/CustomerDashboard.jsx), [`frontend/src/pages/customer/OrderTrackingPage.jsx`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/pages/customer/OrderTrackingPage.jsx)
  * Backend: [`backend/src/controllers/cartController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/cartController.js), [`backend/src/routes/cartRoutes.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/routes/cartRoutes.js)
  * Database Models: `Cart`, `CartItem`, `Session`, `Table`, `ETAPrediction`
* **Verified Features:**
  - Table-scoped anonymous session authentication via QR token URL.
  - Interactive digital menu with category filtering, item descriptions, and food tags.
  - Persistent server-backed cart per session.
  - Stock validation enforcing prepared stock availability and cook-to-order ingredient checks.
  - Real-time order tracking page with live status updates (`PENDING` $\rightarrow$ `PAID` $\rightarrow$ `PREPARING` $\rightarrow$ `READY` $\rightarrow$ `COMPLETED`).
  - Circular countdown timer showing dynamically calculated preparation ETA.
* **Known Limitations:**
  - Guests cannot split bills across multiple devices at the same table (single session cart per table).

---

### Module 03: Waiter & Counter Ordering
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** Floor Waiters, Service Staff
* **Verification Evidence:**
  * Frontend: [`frontend/src/components/VendorDashboard.jsx`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/components/VendorDashboard.jsx) (Table Mode & Order Entry)
  * Backend: [`backend/src/controllers/orderController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/orderController.js)
  * Database Models: `Order`, `Table`, `User`
* **Verified Features:**
  - Waiters select active tables from visual list.
  - Dispatches orders directly into kitchen queue with waiter user attribution.
  - Supports adding subsequent rounds to active table tickets.
* **Known Limitations:**
  - Dedicated lightweight handheld-optimized UI layout does not exist; waiters share the desktop/tablet `VendorDashboard.jsx` interface.

---

### Module 04: Product, Menu & Variant Management
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** Store Managers, Head Chefs, Administrators
* **Verification Evidence:**
  * Frontend: [`frontend/src/components/admin/views/AdminMenuView.jsx`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/components/admin/views/AdminMenuView.jsx)
  * Backend: [`backend/src/controllers/menuController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/menuController.js)
  * Database Models: `Category`, `MenuItem`, `RecipeItem`
* **Verified Features:**
  - Full CRUD operations for menu categories and individual catalog items.
  - Image upload with storage and public URL resolution.
  - Dynamic JSON-based variant management (e.g., Small, Medium, Large) with variant-specific pricing, prepared stock, and prep times.
  - Item toggle switches for active/inactive status and cook-to-order flag.
* **Known Limitations:**
  - Matrix inventory variants (e.g., Color $\times$ Size multi-dimensional retail matrices) require separate item creation or JSON nesting; not structured as relational matrix models.

---

### Module 05: Kitchen Display System (KDS)
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** Kitchen Expeditors, Station Chefs, Line Cooks
* **Verification Evidence:**
  * Frontend: [`frontend/src/components/KitchenDashboard.jsx`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/components/KitchenDashboard.jsx)
  * Real-Time Sockets: [`frontend/src/services/socket.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/services/socket.js), [`backend/src/sockets/socket.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/sockets/socket.js)
  * Database Models: `Order`, `OrderItem`, `OrderStatusHistory`
* **Verified Features:**
  - Real-time order dispatch via Socket.IO room `branch_{id}_kitchen`.
  - Multi-round order indicators ("Round 1", "Round 2") showing cumulative order progression per table.
  - Dynamic kitchen color-coded elapsed time badges (Normal $\rightarrow$ Warning $\rightarrow$ Overdue).
  - One-click status progression (`PAID` $\rightarrow$ `PREPARING` $\rightarrow$ `READY`).
  - Audio chime alerting kitchen staff when new tickets land.
* **Known Limitations:**
  - No split routing across independent preparation stations (e.g., Grill Station vs. Fry Station vs. Bar Display). All orders route to a unified kitchen board.

---

### Module 06: Table & Floorplan Management
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** Hostesses, Floor Managers, Cashiers
* **Verification Evidence:**
  * Frontend: [`frontend/src/components/admin/views/AdminTablesView.jsx`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/components/admin/views/AdminTablesView.jsx)
  * Backend: [`backend/src/controllers/tableController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/tableController.js)
  * Database Models: `Table`, `Session`, `Branch`
* **Verified Features:**
  - Table creation, capacity specification, and branch assignment.
  - Unique QR code token generation and printable QR placard rendering.
  - Table occupancy status tracking (`VACANT` vs. `OCCUPIED`).
  - Active session termination and table release upon payment.
* **Known Limitations:**
  - Grid-based visual layout; does not support graphical drag-and-drop architectural floorplan design.

---

### Module 07: Inventory, Stock & FIFO Lifecycle
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** Inventory Managers, Store Owners, Head Cooks
* **Verification Evidence:**
  * Frontend: [`frontend/src/components/admin/views/AdminInventoryView.jsx`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/components/admin/views/AdminInventoryView.jsx)
  * Backend Services: [`backend/src/services/inventoryDeductionService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/inventoryDeductionService.js)
  * Backend Controllers: [`backend/src/controllers/inventoryController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/inventoryController.js), [`backend/src/controllers/inventoryReceivingBatchController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/inventoryReceivingBatchController.js)
  * Database Models: `InventoryItem`, `RecipeItem`, `InventoryLog`, `InventoryReceivingItem`
* **Verified Features:**
  - **FIFO Batch Layer Deduction:** `_fifoBatchDeduct` consumes stock from `InventoryReceivingItem` records where `remainingQuantity > 0` sorted by `createdAt ASC`.
  - **Stock Restoration:** On order cancellation, `restoreInventoryForOrder` restores `remainingQuantity` on original receiving batches and increments `InventoryItem.stockLevel` with full idempotency protection.
  - **Recipe Bill of Materials (BOM):** Deducts raw ingredients based on MenuItem recipe configurations upon order confirmation.
  - **Prepared Stock Handling:** Supports pre-cooked stock deduction without dropping below zero, seamlessly fulfilling partial quantities from cook-to-order raw ingredients.
  - **Audit Logging:** Every adjustment, receiving entry, and order deduction writes immutable `InventoryLog` records.
* **Known Limitations:**
  - Automated low-stock purchase order generation is manual; the system highlights low stock but does not dispatch automated vendor purchase orders.

---

### Module 08: Multi-Method Payment Settlement
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** Cashiers, Online Customers
* **Verification Evidence:**
  * Backend Controller: [`backend/src/controllers/paymentController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/paymentController.js)
  * Gateway Service: [`backend/src/services/payfastService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/payfastService.js)
  * Database Models: `Payment`, `PaymentSetting`, `Order`
* **Verified Features:**
  - Cash on Delivery (COD) / Direct Counter settlement.
  - Online payment integration via **PayFast APPS** gateway (supporting Easypaisa, JazzCash, UnionPay, and Bank accounts).
  - Secure redirect checkout with PayFast ITN webhook notification (`POST /api/payments/payfast-webhook`) and return-verification fallback (`GET /api/payments/payfast-return`).
  - Cashier split-billing support (settling partial cash and partial digital payments).
* **Known Limitations:**
  - Stripe, PayPal, and international credit card gateways are **NOT IMPLEMENTED**. Integration is tailored to Pakistani digital wallets via PayFast.
  - Physical EMV chip-and-pin card reader hardware integration is not implemented.

---

### Module 09: User Authentication & Role-Based Access Control (RBAC)
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** All Staff, Managers, Customers
* **Verification Evidence:**
  * Backend Middleware: [`backend/src/middleware/authMiddleware.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/middleware/authMiddleware.js)
  * Controllers: [`backend/src/controllers/authController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/authController.js)
  * Database Models: `User`, `EmailOTP`, `Session`
* **Verified Features:**
  - JWT-based authentication with bcrypt password hashing.
  - Four distinct roles: `ADMIN`, `VENDOR` (Cashier/POS), `KITCHEN` (KDS operator), `CUSTOMER`.
  - Route guards enforcing strict role permissions (`requireRole(['ADMIN'])`).
  - Password reset via 6-digit Email OTP with expiration.
* **Known Limitations:**
  - Granular permission matrices (e.g., custom checkboxes per user) are not available; permissions are strictly tied to the four hardcoded roles.

---

### Module 10: Supplier Management & AI OCR Invoice Digitization
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** Purchasing Officers, Inventory Clerks
* **Verification Evidence:**
  * Frontend: [`frontend/src/components/admin/views/AdminSuppliersView.jsx`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/components/admin/views/AdminSuppliersView.jsx)
  * Backend Services: [`backend/src/services/aiOcrService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/aiOcrService.js), [`backend/src/services/groqService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/groqService.js)
  * Database Models: `Supplier`, `InventoryReceiving`, `InventoryReceivingItem`
* **Verified Features:**
  - Supplier profile directory and receiving history.
  - AI OCR digestion: Multi-key rotation across Groq Multimodal Vision LLMs (`qwen/qwen3.8-27b`).
  - **Tesseract.js Fallback:** In-process OCR worker (`extractTextFromImageOCR`) executes when vision models extract 0 items.
  - Line-item preview, quantity and unit cost validation, and draft receiving batch creation.
* **Known Limitations:**
  - Handwritten invoices with low contrast may require manual line-item correction before final stock commitment.

---

### Module 11: Real-Time Operational Analytics & Executive Reporting
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** Business Owners, General Managers, Accountants
* **Verification Evidence:**
  * Frontend: [`frontend/src/components/admin/views/AdminAnalyticsView.jsx`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/components/admin/views/AdminAnalyticsView.jsx)
  * Backend Controller: [`backend/src/controllers/adminController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/adminController.js) (methods: `getDashboardAnalytics`, `getInventoryAnalytics`)
  * Database Models: `Order`, `OrderItem`, `InventoryLog`, `Payment`
* **Verified Features:**
  - Revenue, transaction volume, and average order value (AOV) tracking.
  - Cost of Goods Sold (COGS) calculation based on FIFO batch receipt costs.
  - Top-selling menu items and low-performing product identification.
  - Daily gross margin and inventory consumption logs.
* **Known Limitations:**
  - Reports run real-time aggregation queries against transactional tables; no separate OLAP data warehouse is configured.

---

### Module 12: AI Demand Forecasting & Predictive Kitchen ETA
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** Kitchen Line Cooks, Inventory Planners
* **Verification Evidence:**
  * Backend Services: [`backend/src/services/aiService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/aiService.js), [`backend/src/services/etaService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/etaService.js)
  * Microservice: `ai-service/main.py`, `ai-service/model.py` (FastAPI on Port 8000)
  * Database Models: `DemandForecast`, `ETAPrediction`
* **Verified Features:**
  - **Demand Forecasting:** Random Forest regressor predicting item sales based on weekday, seasonality, exams, and weather.
  - **Deterministic Demand Fallback:** When FastAPI microservice is offline, `aiService.js` automatically falls back to a 3-period Simple Moving Average (SMA).
  - **Kitchen Preparation ETA:** Hybrid model computing base prep time from item specs and parallel kitchen queue workload, adjusted via AI and closed-loop historical delay logs.
  - **Deterministic ETA Fallback:** In `etaService.js`, if the AI microservice fails, the deterministic formula remains active with zero downtime.
* **Known Limitations:**
  - Accuracy of Random Forest depends on historical data volume; cold-start periods default to statistical formulas.

---

### Module 13: Customer Loyalty & CRM
* **Classification:** **PROPOSED / ROADMAP**
* **Current Status:**
  - Customer contact details (`customerPhone`, `customerEmail`) are captured on `Order` and `Session` records.
  - A formalized Loyalty Point engine, tiered member rewards, point redemptions, and SMS/WhatsApp marketing campaigns do **NOT** exist in code.

---

### Module 14: Security, Session Governance & Audit Trail
* **Classification:** **IMPLEMENTED & VERIFIED**
* **Target Users:** System Administrators, Security Compliance Officers
* **Verification Evidence:**
  * Backend Services: [`backend/src/services/sessionService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/sessionService.js), [`backend/src/services/qrSecurityService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/qrSecurityService.js)
  * Database Models: `Session`, `AuditLog`, `ApiIdempotency`
* **Verified Features:**
  - Single active session enforcement per dining table.
  - Mutex locking on table sessions to prevent concurrent conflicting checkout operations.
  - API idempotency middleware preventing duplicate order creation or double billing.
  - Centralized immutable `AuditLog` recording critical managerial events.
* **Known Limitations:**
  - Audit logs are stored in the primary operational PostgreSQL database rather than a tamper-evident write-once archive.

---

### Module 15: Multi-Branch & Multi-Tenant Infrastructure
* **Classification:** **PARTIALLY IMPLEMENTED (Multi-Branch Only; Multi-Tenancy Proposed)**
* **Verification Evidence:**
  * Database Model: `Branch` in [`backend/prisma/schema.prisma`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/prisma/schema.prisma)
  * Optional FK: `branchId` present on `Branch`, `Table`, `User`, `MenuItem`, `Order`, `InventoryItem`, `InventoryReceiving`.
* **Current Reality:**
  - Enables a single business owner to manage multiple physical store locations under one database.
  - **Multi-Tenancy Status:** There is NO `tenantId` field and NO organizational data isolation. Commercial SaaS multi-tenancy requires engineering execution as outlined in the Technical Assessment.

---

### Module 16: Omnichannel & Open API Gateway
* **Classification:** **PROPOSED / ROADMAP**
* **Current Status:**
  - Internal REST API endpoints exist to power the React frontend.
  - Public third-party API key management, rate-limiting quotas, developer documentation, and outbound event webhooks do **NOT** exist in the codebase.

---

## 4. Multi-Industry Capability & Readiness Assessment

Rather than assigning speculative percentage scores, each commercial sector is classified using five rigorous engineering categories:
1. **Currently supported and verified:** Operates out-of-the-box using existing workflows.
2. **Partially supported:** Functional, but lacks specialized industry polish.
3. **Requires configuration:** Achievable via data setup without writing new code.
4. **Requires new development:** Core workflows missing; requires schema, controller, or UI code.
5. **Not supported:** Fundamentally incompatible with current system architecture.

```mermaid
flowchart TD
    Industry["Target Commercial Industries"]
    Industry --> G1["Food & Beverage / Hospitality"]
    Industry --> G2["Retail & Commerce"]
    Industry --> G3["Specialized Services & Healthcare"]

    G1 --> F1["Full-Service Restaurants: Currently Supported"]
    G1 --> F2["Cafes & Coffee Shops: Currently Supported"]
    G1 --> F3["Fast Food & QSR: Currently Supported"]
    G1 --> F4["Canteens & Messes: Requires Configuration"]
    G1 --> F5["Food Courts: Requires New Development"]

    G2 --> R1["General Retail Boutiques: Partially Supported"]
    G2 --> R2["Supermarkets & Grocery: Requires New Development"]
    G2 --> R3["Wholesale & Distribution: Requires New Development"]

    G3 --> S1["Pharmacies & Medical: Requires New Development"]
    G3 --> S2["Salons & Barbershops: Requires New Development"]
```

### Detailed Industry Evaluation Matrix

| Commercial Industry | Current Readiness Classification | Supported Features Out-of-the-Box | Gaps Requiring Configuration or Development |
| :--- | :--- | :--- | :--- |
| **Full-Service Restaurants** | **Currently supported and verified** | Table Dine-in, Waiter ordering, Multi-round tickets, KDS displays, Grouped table billing, Recipe FIFO stock. | Advanced split-by-seat billing; graphical drag-and-drop floorplan design. |
| **Cafes & Coffee Shops** | **Currently supported and verified** | Rapid counter checkout, Size/Variant pricing, Cash/Online payments, Daily register reports. | Loyalty stamp card integration. |
| **Fast Food & QSR** | **Currently supported and verified** | Express counter ordering, Kitchen display queue, Prepared stock tracking, Instant order receipts. | Self-service kiosk hardware lock mode; dual customer-facing pole displays. |
| **Canteens & Messes** | **Requires configuration** | Rapid menu selection, COD/prepaid billing, Daily prep stock limits, Multi-cashier support. | Meal-plan subscription accounts; student RFID card scan integration. |
| **Food Courts (Multi-Vendor)** | **Requires new development** | Centralized checkout and payment recording. | Multi-vendor revenue splitting; vendor-specific KDS ticket isolation; vendor payout ledger. |
| **Retail & Boutiques** | **Partially supported** | Barcode text search, Category navigation, FIFO inventory valuation, Supplier receiving. | Fast barcode scanner listener; returns/exchanges workflow; cash drawer serial trigger. |
| **Supermarkets & Grocery** | **Requires new development** | Catalog and inventory tracking. | Continuous high-speed barcode checkout; RS232 electronic weigh scale integration; price-embedded barcode parsing. |
| **Wholesale & Distribution** | **Requires new development** | Bulk receiving and supplier tracking. | Customer credit lines / Accounts Receivable; tier-based bulk pricing; shipping/packing slips. |
| **Pharmacies & Medical Stores**| **Requires new development** | Stock level alerts and supplier receiving. | Strict batch and expiry date mandatory controls; drug scheduling; prescription image attachment. |
| **Salons & Barbershops** | **Requires new development** | Basic cashier billing and payment logging. | Stylist appointment booking calendar; staff commission splitting; service duration time slots. |

---

## 5. Standalone Module Viability Analysis

Can individual modules be unbundled and operated independently?

| Module Configuration | Standalone Feasibility | Operational Workflow |
| :--- | :---: | :--- |
| **Standalone POS (No KDS, No Inventory)** | **100% Viable** | Store uses POS for pure billing. Items are created with zero recipes. Order confirmation marks order `COMPLETED` immediately without kitchen routing. |
| **Standalone Inventory & Invoices (No POS)** | **100% Viable** | Back-office warehouse uses ZOVIK solely for supplier management, AI OCR invoice scanning, FIFO receiving logs, and manual stock audits. |
| **Cloud Kitchen KDS + QR (No Counter POS)** | **100% Viable** | Diners/Deliveries order via QR or online cart. Orders inject straight into `KitchenDashboard.jsx`. Chefs fulfill orders without a cashier counter terminal. |
| **Standalone KDS (No QR Ordering)** | **100% Viable** | Cashiers manually enter orders into `VendorDashboard.jsx`. Tickets route immediately to Kitchen KDS displays over WebSockets. |

---

## 6. Strategic Conclusion

ZOVIK POS has achieved verified implementation across core Point of Sale, Kitchen Display, FIFO Inventory, and AI microservice workflows. Its design supports immediate deployment in Full-Service Restaurants, Cafes, and Quick-Service venues. 

Expanding into General Retail, Supermarkets, Pharmacies, and Multi-Tenant SaaS requires deliberate engineering execution rather than feature flag configuration alone, as detailed in the companion technical and structural reports.
