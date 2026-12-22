# ZOVIK POS — Enterprise Module Dependency & Integration Map

**Document Type:** Technical Integration Specification & Dependency Architecture  
**Version:** 2.0.0 (Post-Audit Corrected Edition)  
**Target Audience:** Software Architects, Integration Engineers, Technical Product Managers  
**Database Scope:** 26 Verified Prisma Models across Relational Persistence Layer

---

## 1. Architectural Taxonomy & Dependency Paradigm

To support a modular product model where customers subscribe only to the capabilities their business demands, ZOVIK organizes its domain services into four structural layers:

1. **Core Platform (Foundation):** Essential services required by every deployment regardless of industry.
2. **Reusable Business Management Modules:** Common commercial capabilities shared across retail, hospitality, and service operations.
3. **Industry-Specific Modules:** Dedicated workflows tailored specifically to Food & Beverage (Hospitality) operations.
4. **Optional Add-ons & Proposed Modules:** Advanced intelligence, external gateways, and roadmap features.

```mermaid
flowchart TD
    subgraph CorePlatform["1. Core Platform (Foundation)"]
        M15["M15: Branch Infrastructure (Single-Tenant)"]
        M09["M09: User Auth & RBAC"]
        M14["M14: Security, Session & Audit Engine"]
    end

    subgraph BusinessManagement["2. Reusable Business Management Modules"]
        M04["M04: Product Catalog & Variants"]
        M01["M01: Cashier POS & Express Billing"]
        M07["M07: Inventory, Stock & FIFO Lifecycle"]
        M08["M08: Multi-Method Payment Settlement"]
        M10["M10: Supplier Management & OCR Invoices"]
        M11["M11: Operational Analytics & Reporting"]
    end

    subgraph IndustryFNB["3. Industry-Specific Modules (Hospitality / F&B)"]
        M02["M02: QR Table Dine-In Ordering"]
        M03["M03: Waiter & Counter Ordering"]
        M05["M05: Kitchen Display System (KDS)"]
        M06["M06: Table & Floorplan Management"]
        M12["M12: AI Kitchen ETA & Demand Forecasting"]
    end

    subgraph RoadmapAddons["4. Optional Add-ons & Roadmap"]
        M13["M13: Customer Loyalty & CRM (Proposed)"]
        M16["M16: Omnichannel & Open API Gateway (Proposed)"]
    end

    CorePlatform --> BusinessManagement
    BusinessManagement --> IndustryFNB
    BusinessManagement --> RoadmapAddons
```

---

## 2. Comprehensive 16-Module Interaction Matrix

The matrix below maps dependencies between modules. Each cell indicates whether the relationship is:
- **`[REQ]` Hard Prerequisite:** The target module cannot initialize or operate without this provider.
- **`[OPT]` Soft Enhancement:** The target module operates independently, but provides enhanced capabilities if this module is active.
- **`[ - ]` Independent:** No direct operational dependency.

| Ingesting Module \ Providing Module | M01 POS | M02 QR | M04 Menu | M05 KDS | M06 Table | M07 Inv | M08 Pay | M09 Auth | M10 Sup | M11 Rep | M12 AI | M14 Sec | M15 Branch |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **M01: Cashier POS** | — | [OPT] | [REQ] | [OPT] | [OPT] | [OPT] | [REQ] | [REQ] | [ - ] | [ - ] | [OPT] | [REQ] | [REQ] |
| **M02: QR Dine-In Ordering** | [OPT] | — | [REQ] | [OPT] | [REQ] | [OPT] | [REQ] | [OPT] | [ - ] | [ - ] | [OPT] | [REQ] | [REQ] |
| **M03: Waiter Ordering** | [OPT] | [ - ] | [REQ] | [OPT] | [REQ] | [OPT] | [REQ] | [REQ] | [ - ] | [ - ] | [OPT] | [REQ] | [REQ] |
| **M04: Catalog & Variants** | [ - ] | [ - ] | — | [ - ] | [ - ] | [OPT] | [ - ] | [REQ] | [ - ] | [ - ] | [OPT] | [REQ] | [REQ] |
| **M05: Kitchen Display (KDS)** | [OPT] | [OPT] | [REQ] | — | [OPT] | [OPT] | [ - ] | [REQ] | [ - ] | [ - ] | [OPT] | [REQ] | [REQ] |
| **M06: Table Management** | [OPT] | [OPT] | [ - ] | [ - ] | — | [ - ] | [ - ] | [REQ] | [ - ] | [ - ] | [ - ] | [REQ] | [REQ] |
| **M07: Inventory & FIFO** | [OPT] | [OPT] | [REQ] | [OPT] | [ - ] | — | [ - ] | [REQ] | [OPT] | [ - ] | [OPT] | [REQ] | [REQ] |
| **M08: Payment Settlement** | [REQ] | [REQ] | [ - ] | [ - ] | [ - ] | [ - ] | — | [REQ] | [ - ] | [ - ] | [ - ] | [REQ] | [REQ] |
| **M09: User Auth & RBAC** | [ - ] | [ - ] | [ - ] | [ - ] | [ - ] | [ - ] | [ - ] | — | [ - ] | [ - ] | [ - ] | [REQ] | [REQ] |
| **M10: Supplier & OCR** | [ - ] | [ - ] | [OPT] | [ - ] | [ - ] | [REQ] | [ - ] | [REQ] | — | [ - ] | [OPT] | [REQ] | [REQ] |
| **M11: Analytics & Reports** | [OPT] | [OPT] | [OPT] | [OPT] | [OPT] | [OPT] | [OPT] | [REQ] | [OPT] | — | [OPT] | [REQ] | [REQ] |
| **M12: AI Forecasting & ETA** | [OPT] | [ - ] | [OPT] | [OPT] | [ - ] | [OPT] | [ - ] | [REQ] | [ - ] | [REQ] | — | [REQ] | [REQ] |
| **M14: Security & Audit** | [REQ] | [REQ] | [REQ] | [REQ] | [REQ] | [REQ] | [REQ] | [REQ] | [REQ] | [REQ] | [REQ] | — | [REQ] |
| **M15: Branch Infrastructure**| [ - ] | [ - ] | [ - ] | [ - ] | [ - ] | [ - ] | [ - ] | [ - ] | [ - ] | [ - ] | [ - ] | [REQ] | — |

*(Note: M13 Loyalty and M16 Open API Gateway are omitted from the active runtime matrix as they are proposed roadmap features).*

---

## 3. Detailed Data Pipelines & Flow Specifications

### 3.1 M01: Cashier POS & Express Billing
* **Input Ingested:** `Category`, `MenuItem`, `Table` (optional), `PaymentMethod`.
* **Output Produced:** `Order` (status: `PAID` or `PENDING`), `OrderItem`, `Payment`, `InventoryLog` (via deduction service), Socket.IO event `order:new`.
* **Database Models Touched:** `Order`, `OrderItem`, `Payment`, `InventoryItem`, `InventoryLog`, `MenuItem`.
* **Hard Prerequisites:** M09 (Auth), M14 (Security/Session), M15 (Branch), M04 (Catalog).
* **Behavior When Soft Enhancements Are Absent:**
  * *Without M07 (Inventory):* POS creates orders and records payments without decrementing stock levels or creating inventory logs.
  * *Without M05 (KDS):* Order status transitions straight from `PAID` to `COMPLETED` upon checkout.
  * *Without M06 (Table Mgmt):* POS defaults to Counter/Takeaway mode, bypassing table assignment.

### 3.2 M02: Contactless QR Table Dine-In Ordering
* **Input Ingested:** `Table` (QR token), `Category`, `MenuItem`, `Session` (temporary table session).
* **Output Produced:** `Cart`, `CartItem`, `Order` (status: `PENDING` or `PAYMENT_PENDING`), `ETAPrediction`, Socket.IO events `order:created`, `kds:new_ticket`.
* **Database Models Touched:** `Session`, `Cart`, `CartItem`, `Order`, `OrderItem`, `ETAPrediction`, `Table`.
* **Hard Prerequisites:** M04 (Catalog), M06 (Table & QR tokens), M14 (Session Security), M15 (Branch).
* **Behavior When Soft Enhancements Are Absent:**
  * *Without M08 (Online Gateway):* Operates strictly in Cash on Delivery / Pay-at-Counter mode.
  * *Without M05 (KDS):* Dispatches ticket directly to cashier dashboard for manual kitchen ticketing.
  * *Without M12 (AI ETA):* Calculates preparation duration using the base deterministic formula from `MenuItem.prepTime`.

### 3.3 M05: Kitchen Display System (KDS)
* **Input Ingested:** Real-time incoming tickets via Socket.IO room `branch_{id}_kitchen`, `Order`, `OrderItem`.
* **Output Produced:** Status transitions (`PAID` $\rightarrow$ `PREPARING` $\rightarrow$ `READY`), `OrderStatusHistory`, Socket.IO events `order:status_updated`, `kds:ticket_ready`.
* **Database Models Touched:** `Order`, `OrderStatusHistory`, `ETAPrediction` (logs actual completion time).
* **Hard Prerequisites:** M09 (Kitchen Auth Role), M15 (Branch), M14 (WebSocket Security).
* **Behavior When Soft Enhancements Are Absent:**
  * *Without M02 (QR):* Displays only orders entered directly by cashiers and waiters.
  * *Without M12 (AI Microservice):* Elapsed time tracking operates purely in client browser memory without predictive load adjustments.

### 3.4 M07: Inventory, Stock & FIFO Lifecycle
* **Input Ingested:** Trigger calls from order confirmation/cancellation, `RecipeItem` BOM mappings, manual stock adjustments.
* **Output Produced:** `InventoryLog` records, `InventoryItem.stockLevel` changes, `InventoryReceivingItem.remainingQuantity` decrements/restorations.
* **Database Models Touched:** `InventoryItem`, `RecipeItem`, `InventoryLog`, `InventoryReceivingItem`, `MenuItem`.
* **Hard Prerequisites:** M09 (Admin Auth), M15 (Branch), M04 (Catalog Items to bind recipes).
* **Behavior When Soft Enhancements Are Absent:**
  * *Without M10 (OCR Invoices):* Batches are created via manual stock receiving entry.
  * *Without M12 (AI Forecasting):* Stock reordering relies strictly on minimum threshold alerts (`minStock`).

### 3.5 M10: Supplier Management & OCR Digitization
* **Input Ingested:** Uploaded invoice image/PDF, `Supplier` profiles, `InventoryItem` SKU mappings.
* **Output Produced:** `InventoryReceiving`, `InventoryReceivingItem` (initialized with `remainingQuantity = quantity` for FIFO tracking).
* **Database Models Touched:** `Supplier`, `InventoryReceiving`, `InventoryReceivingItem`, `InventoryItem`.
* **Hard Prerequisites:** M07 (Inventory Catalog), M09 (Admin Auth), M15 (Branch).
* **Fallback Behavior:** If Groq Vision fails, automatically falls back to in-process Tesseract.js OCR.

### 3.6 M12: AI Forecasting & Predictive Kitchen ETA
* **Input Ingested:** Historical `Order` timestamps, volume, seasonal/weather metadata, active KDS queue depth.
* **Output Produced:** `DemandForecast` (predicted item sales), `ETAPrediction` (predicted prep duration).
* **Database Models Touched:** `DemandForecast`, `ETAPrediction`, reads `Order`, `OrderItem`, `MenuItem`.
* **Hard Prerequisites:** M04 (Catalog), M11 (Historical Order Data), M15 (Branch).
* **Fallback Behavior:**
  * *Python Microservice Down:* Demand forecasting automatically falls back to a 3-period Simple Moving Average (SMA) in `aiService.js`.
  * *Python Microservice Down:* Kitchen ETA automatically falls back to deterministic parallel queue workload calculation in `etaService.js`.

---

## 4. Standalone Module Deployability & Packaging Profiles

Can ZOVIK modules operate independently? The analysis below confirms which operational profiles are genuinely viable without code rewrites.

```mermaid
classDiagram
    class StandalonePOSProfile {
        +M01 Cashier POS
        +M04 Product Catalog
        +M08 Payments (COD/PayFast)
        +M09 Auth & RBAC
        +M14 Security & Session
        +M15 Branch Infrastructure
    }

    class InventoryAddon {
        +M07 Stock & FIFO Tracking
        +M10 Supplier & OCR Receiving
    }

    class KitchenOperationsAddon {
        +M05 Kitchen Display (KDS)
        +M06 Table & Floorplan
        +M02 QR Table Ordering
    }

    class AIIntelligenceAddon {
        +M12 Forecasting & ETA
        +M11 Operational Analytics
    }

    StandalonePOSProfile <|-- InventoryAddon : Augments with Stock
    StandalonePOSProfile <|-- KitchenOperationsAddon : Augments with Hospitality
    StandalonePOSProfile <|-- AIIntelligenceAddon : Augments with Predictions
```

### 4.1 Retail & Supermarket Standalone Profile (No Restaurant Features)
* **Active Modules:** M01 (POS), M04 (Catalog), M07 (Inventory & FIFO), M08 (Payments), M09 (Auth), M10 (Suppliers/Receiving), M11 (Reports), M14 (Security), M15 (Branch).
* **Deactivated Modules:** M02 (QR Dine-in), M03 (Waiter POS), M05 (KDS), M06 (Tables/Floors), M12 (Kitchen Prep ETA).
* **Engineering Feasibility:** **100% Viable.**
  * The POS interface hides table selection and routes checkouts as counter transactions.
  * Inventory deducts stock directly without requiring Recipe BOM entries.
  * Orders transition directly from checkout to `COMPLETED`.

### 4.2 Ghost / Cloud Kitchen Profile (No Front-of-House Counter)
* **Active Modules:** M04 (Catalog), M05 (KDS), M07 (Inventory & Recipes), M08 (Online Payments), M09 (Auth), M11 (Reports), M12 (AI Forecasting & ETA), M15 (Branch).
* **Deactivated Modules:** M01 (Cashier Counter POS), M02 (Table QR), M06 (Table Floorplans).
* **Engineering Feasibility:** **100% Viable.**
  * Orders inject directly into `KitchenDashboard.jsx` via online carts.
  * Chefs fulfill orders using the KDS interface without physical cashier involvement.

### 4.3 Standalone Warehouse & Purchasing Profile (No POS Billing)
* **Active Modules:** M04 (Product Catalog), M07 (Inventory & FIFO Tracking), M10 (Suppliers & OCR Invoices), M11 (Inventory Analytics), M09 (Auth), M14 (Security), M15 (Branch).
* **Deactivated Modules:** M01 (POS), M02 (QR), M03 (Waiters), M05 (KDS), M06 (Tables), M08 (Payments), M12 (Kitchen ETA).
* **Engineering Feasibility:** **100% Viable.**
  * Operates strictly as an inventory management and supplier receiving system.
  * Stock levels are updated via OCR invoice digestion, manual receiving batches, and audit adjustments.

---

## 5. Cascading Failure, Graceful Degradation & Resilience Circuit

A mission-critical operational platform must not fail catastrophically when an external service is unavailable. The resilience circuit below is verified in the actual codebase:

```mermaid
sequenceDiagram
    autonumber
    actor Staff as Cashier / Kitchen Staff
    participant Gateway as Node.js Gateway
    participant AI as Python ML Service (:8000)
    participant Groq as Groq Vision API
    participant DB as PostgreSQL Database

    Note over Gateway,AI: Circuit 1: AI Microservice Outage
    Staff->>Gateway: Request Demand Forecast / ETA
    Gateway->>AI: POST /predict or /predict-eta (Timeout: 500ms / 2000ms)
    AI--xGateway: Connection Refused / Timeout
    Note over Gateway: Catch Exception & Fire Local Fallback
    Gateway->>DB: Query historical sales / MenuItem prepTime
    Gateway-->>Staff: Return SMA moving average / deterministic queue ETA

    Note over Gateway,Groq: Circuit 2: Groq Cloud Vision Outage
    Staff->>Gateway: Upload Supplier Invoice Image
    Gateway->>Groq: POST Multimodal Vision
    Groq--xGateway: Rate Limit (429) or Network Error
    Note over Gateway: Fallback to In-Process Tesseract.js Worker
    Gateway->>Gateway: extractTextFromImageOCR(buffer)
    Gateway-->>Staff: Return extracted invoice line items
```

### Verified Fallback Matrix

| Subsystem | Potential Failure Point | Automated Fallback Strategy | Verified Code Location |
| :--- | :--- | :--- | :--- |
| **Demand Forecasting** | Python FastAPI (:8000) offline | Intercepts error and calculates 3-period Simple Moving Average (SMA). | [`backend/src/services/aiService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/aiService.js) |
| **Kitchen Prep ETA** | Python FastAPI (:8000) offline | Intercepts error and calculates deterministic formula from parallel queue workload. | [`backend/src/services/etaService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/etaService.js) |
| **Invoice OCR** | Groq API rate limit or outage | Dynamic API key rotation; falls back to in-process Tesseract.js OCR worker. | [`backend/src/services/groqService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/groqService.js) |
| **WebSocket Events** | Network drop or proxy block | Socket.IO client automatically falls back to HTTP long-polling transport. | [`frontend/src/services/socket.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/services/socket.js) |
| **Online Payment** | Gateway timeout / reject | Order remains in `PENDING` state; customer prompted to settle via Cash/COD. | [`backend/src/controllers/paymentController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/paymentController.js) |
| **Database Contention** | Transient concurrency locks | `dbRetry.js` middleware executes 3-attempt exponential backoff. | `backend/src/middleware/dbRetry.js` |

---

## 6. Integration Architecture Summary

The dependency architecture of ZOVIK demonstrates high structural cohesion and clean domain boundaries:
- Foundational catalog and security layers provide universal support.
- Specialized hospitality components (KDS, QR Ordering, Table Floorplans) operate as optional, non-blocking extensions.
- Core business management modules (Cashier POS, FIFO Inventory, Supplier Receiving) can be packaged independently for non-restaurant commercial sectors without architectural refactoring.
