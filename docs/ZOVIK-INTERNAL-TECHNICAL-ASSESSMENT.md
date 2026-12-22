# ZOVIK POS — Internal Technical Assessment & SaaS Architecture Roadmap

**Document Type:** Internal Engineering Assessment & Multi-Tenant Architectural Blueprint  
**Version:** 2.0.0 (Post-Audit Corrected Edition)  
**Target Audience:** Lead Architects, Senior Software Engineers, DevOps Leads, Technical Project Managers  
**Current System State:** Single-Tenant, Multi-Branch Web Application (SaaS Multi-Tenancy Proposed)  
**Database Model Count:** Exactly 26 Verified Prisma Models

---

## 1. System Architecture & Technical Stack Inventory

The ZOVIK platform is built on an asynchronous, decoupled web architecture comprising a Node.js API gateway, a React single-page frontend, a PostgreSQL database, an external Python ML forecasting microservice, and an OCR processing engine.

```mermaid
flowchart TB
    subgraph ClientLayer["Frontend Client Layer (Vite + React)"]
        UI_Customer["Customer QR Portal<br/>(CustomerDashboard.jsx)"]
        UI_Vendor["Cashier & Waiter POS<br/>(VendorDashboard.jsx)"]
        UI_Kitchen["Kitchen Display KDS<br/>(KitchenDashboard.jsx)"]
        UI_Admin["Admin Management Suite<br/>(AdminMenuView, AdminInventoryView, etc.)"]
    end

    subgraph GatewayLayer["API & Communication Gateway (Node.js / Express)"]
        HTTP_API["Express REST Routes<br/>(auth, order, menu, inventory, payment, table)"]
        WS_Server["Socket.IO Event Gateway<br/>(transports: ['websocket', 'polling'])"]
        Auth_MW["authMiddleware.js<br/>(JWT + Roles: ADMIN, VENDOR, KITCHEN, CUSTOMER)"]
        Deduct_Svc["inventoryDeductionService.js<br/>(FIFO Batch Deduction & Restoration)"]
    end

    subgraph DataLayer["Persistence Layer (PostgreSQL)"]
        Prisma["Prisma ORM 5.x<br/>(26 Domain Models)"]
        Postgres[(PostgreSQL Database<br/>Single-Tenant Shared Schema)]
    end

    subgraph ExternalIntelligence["Intelligence & Gateway Integrations"]
        FastAPI["Python FastAPI ML Service (:8000)<br/>(/predict, /predict-eta)"]
        Groq["Groq Cloud Vision API<br/>(qwen/qwen3.8-27b Multimodal)"]
        Tesseract["In-Process Tesseract.js Worker<br/>(extractTextFromImageOCR fallback)"]
        PayFast["PayFast APPS Gateway<br/>(ITN Webhook: /api/payments/payfast-webhook)"]
    end

    ClientLayer <-->|HTTP REST / JSON| HTTP_API
    ClientLayer <-->|WebSocket Events| WS_Server
    HTTP_API --> Auth_MW
    HTTP_API --> Deduct_Svc
    HTTP_API --> Prisma
    Prisma --> Postgres
    HTTP_API <-->|HTTP POST / 500ms timeout| FastAPI
    HTTP_API <-->|HTTPS API Keys| Groq
    HTTP_API --> Tesseract
    HTTP_API <-->|Redirect & ITN Webhook| PayFast
```

### Verified Technical Inventory

| Component | Technology | Verified File Paths & Implementation Notes |
| :--- | :--- | :--- |
| **Backend Runtime** | Node.js (v18+) / Express | [`backend/src/server.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/server.js) |
| **Persistence ORM** | Prisma ORM 5.x | [`backend/prisma/schema.prisma`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/prisma/schema.prisma) (26 verified models) |
| **Relational Database** | PostgreSQL | Shared relational database schema |
| **Real-Time Engine** | Socket.IO | [`backend/src/sockets/socket.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/sockets/socket.js), [`frontend/src/services/socket.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/services/socket.js) |
| **AI ML Microservice** | Python 3.10+ / FastAPI | `ai-service/main.py`, `ai-service/model.py` (Port 8000) |
| **AI Vision & OCR** | Groq Cloud API + Tesseract.js | [`backend/src/services/groqService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/groqService.js), [`backend/src/services/aiOcrService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/aiOcrService.js) |
| **Payment Gateway** | PayFast APPS (Pakistan) | [`backend/src/services/payfastService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/payfastService.js), [`backend/src/controllers/paymentController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/paymentController.js) |
| **Frontend Framework** | React 18 / Vite | Tailwind CSS, Lucide React, Axios |

---

## 2. In-Depth Technical Validation of Core Subsystems

### 2.1 FIFO Inventory Deduction & Restoration
* **Verified Implementation:**
  * FIFO deduction is implemented in `_fifoBatchDeduct` inside [`backend/src/services/inventoryDeductionService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/inventoryDeductionService.js).
  * Consumes stock from `InventoryReceivingItem` records matching `inventoryItemId` where `remainingQuantity > 0`, ordered strictly by `createdAt: 'asc'`.
  * For each consumed batch, updates `remainingQuantity` on the batch record and creates an `InventoryLog` entry of type `USAGE` with `unitCost`, `batchNumber`, `expiryDate`, and `receivingItemId`.
* **Idempotent Restoration:**
  * When an order is cancelled or refunded, `restoreInventoryForOrder` scans existing `InventoryLog` records.
  * It increments `remainingQuantity` on each corresponding `InventoryReceivingItem` (capped at original received quantity) and creates a `RESTORATION` log.
  * Emits an `INVENTORY_RESTORED` status to `OrderStatusHistory` to guarantee idempotency against multiple cancellation calls.
* **Prepared Stock vs. Cook-to-Order:**
  * For items with prepared stock, `inventoryDeductionService.js` decrements `MenuItem.stock` down to zero, and fulfills any remainder quantity by deducting raw ingredients from `InventoryItem` records via Recipe BOM.

### 2.2 Artificial Intelligence & Microservice Resilience
* **Demand Forecasting:**
  * Implemented in [`backend/src/services/aiService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/aiService.js).
  * Calls `POST /predict` on Python FastAPI service (timeout: 500ms).
  * **Verified Fallback:** If the Python microservice is offline (`ECONNREFUSED` or timeout), `aiService.js` catches the exception and computes a **Simple Moving Average (SMA)** of the last 3 periods, returning `{ forecast, confidence: 0.6, source: 'node-fallback-sma' }`.
* **Kitchen Preparation ETA:**
  * Implemented in [`backend/src/services/etaService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/etaService.js).
  * Computes deterministic queue load: $\text{orderLoadMinutes} + \text{queueLoadMinutes}$ divided by parallel kitchen capacity (`KITCHEN_PARALLEL_CAPACITY = 4`).
  * Queries recent completed orders in `ETAPrediction` to compute closed-loop historical delay.
  * Submits features to `POST /predict-eta` (timeout: 2000ms).
  * **Verified Fallback:** If the AI model is down, `etaService.js` catches the error and returns the deterministic formula result directly with zero operational downtime.

### 2.3 OCR Invoice Processing & Tesseract Fallback
* **Primary Pipeline:** [`backend/src/services/groqService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/groqService.js) uses dynamic API key rotation across Groq Multimodal Vision endpoints (`qwen/qwen3.8-27b`).
* **Verified Fallback:** If vision processing fails or extracts 0 valid line items, `groqService.js` invokes `extractTextFromImageOCR` using `tesseract.js` (`createWorker('eng')`), passing extracted raw text to the text LLM parser for structured field recovery.

### 2.4 Real-Time WebSockets & Transport Fallback
* **Verified Implementation:**
  * Real-time socket client in [`frontend/src/services/socket.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/frontend/src/services/socket.js) explicitly defines:
    ```javascript
    export const socket = io(getSocketUrl(), {
      transports: ['websocket', 'polling'],
      autoConnect: false,
    });
    ```
  * If the WebSocket connection fails or is blocked by intermediate firewalls, Socket.IO client automatically falls back to HTTP long-polling.

### 2.5 Payment Gateway Reality
* **Integrated Gateways:** PayFast APPS gateway is implemented in [`backend/src/services/payfastService.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/services/payfastService.js) and [`backend/src/controllers/paymentController.js`](file:///c:/Users/wajiz.pk/Downloads/zovikposv1/backend/src/controllers/paymentController.js). It accepts Easypaisa, JazzCash, UnionPay, and Bank Accounts.
* **Unimplemented Gateways:** Stripe, PayPal, Razorpay, and direct credit card merchant processors do **NOT** exist in the repository.

### 2.6 Public APIs & Webhooks
* **Verified State:**
  * Incoming Webhook: Only one webhook exists—`POST /api/payments/payfast-webhook` for PayFast payment status notifications.
  * Outbound Webhooks: **NONE** exist in code.
  * Public Third-Party API: **NONE** exist. All endpoints are internal application routes.

---

## 3. Data Isolation & SaaS Architecture Status

A critical architectural distinction must be maintained between the current production implementation and the proposed multi-tenant SaaS state.

```mermaid
classDiagram
    class CurrentProductionModel {
        +Single Database
        +Single Business Organization
        +Optional branchId on 6 models
        +No tenantId column
        +No subscription entitlement check
        +Hardcoded Roles: ADMIN, VENDOR, KITCHEN, CUSTOMER
    }

    class ProposedSaaSExtension {
        +Single Database (Shared Schema)
        +tenantId on ALL domain models
        +Prisma Client $extends tenant isolation
        +TenantSubscription & SubscriptionPlan models
        +entitlementMiddleware.js feature flag guards
        +Dynamic custom permissions per role
    }

    CurrentProductionModel ..> ProposedSaaSExtension : Evolution Path (Phases 1-4)
```

### Reality Comparison Table

| Architecture Dimension | Current Implementation | Target SaaS Implementation | Implementation Gap |
| :--- | :--- | :--- | :--- |
| **Tenant Isolation** | **None.** Single database instance serves one business entity. | Row-level tenant isolation via mandatory `tenantId` on all business models. | Requires schema migration and Prisma Client extension middleware. |
| **Branch Management** | **Optional `branchId` on 6 models** (`Branch`, `Table`, `User`, `MenuItem`, `Order`, `InventoryItem`, `InventoryReceiving`). | Hierarchical: Organization (`Tenant`) $\rightarrow$ Branches (`Branch`) $\rightarrow$ Stations. | `Category`, `Supplier`, `Payment` lack branch scoping; must be scoped by `tenantId`. |
| **Subscription Entitlements** | **None.** All features accessible to their assigned role. | Dynamic feature flags (`pos_billing`, `kds`, `recipe_costing`, `ai_forecasting`) enforced per tenant. | Requires `SubscriptionPlan` model and backend entitlement middleware. |
| **User Roles & RBAC** | **Static 4-Role System:** `ADMIN`, `VENDOR`, `KITCHEN`, `CUSTOMER` enforced in `authMiddleware.js`. | Tenant-scoped RBAC with customizable permission sets per employee. | Static roles hardcoded in middleware; cannot create custom roles in UI. |
| **Public API & Webhooks** | **Internal Only.** One incoming PayFast ITN webhook. | REST API with API keys, rate-limiting, and outbound event webhooks. | Requires API gateway routes, webhook dispatch worker, and key management models. |

---

## 4. Multi-Tenant SaaS Evolution: 4-Phase Implementation Roadmap

To transition ZOVIK into a multi-tenant commercial SaaS without disrupting existing workflows, engineering must execute in four controlled, additive phases:

```mermaid
flowchart LR
    P1["Phase 1: Multi-Tenant Data Isolation<br/>- Add Tenant model<br/>- Add tenantId FKs<br/>- Prisma $extends middleware"]
    --> P2["Phase 2: Entitlement Enforcement<br/>- Subscription models<br/>- entitlementMiddleware.js<br/>- UI route masking"]
    --> P3["Phase 3: Industry Workflows<br/>- Barcode scanner integration<br/>- Pharmacy batch tracking<br/>- Hardware print drivers"]
    --> P4["Phase 4: Billing & Developer Platform<br/>- Automated SaaS billing<br/>- Public API & Webhooks<br/>- Self-serve portal"]
```

### Phase 1: Row-Level Multi-Tenant Isolation
* **Objective:** Ensure no tenant can ever read or write another tenant's data.
* **Prisma Schema Additions:**
  ```prisma
  model Tenant {
    id          String   @id @default(uuid())
    name        String
    slug        String   @unique
    status      String   @default("ACTIVE")
    branches    Branch[]
    users       User[]
    createdAt   DateTime @default(now())
    updatedAt   DateTime @updatedAt
  }
  ```
* **ORM Enforcement Pattern:**
  Utilize Prisma Client Extensions (`prisma.$extends`) to automatically inject `where: { tenantId }` into all database queries:
  ```javascript
  // backend/src/config/tenantPrisma.js
  const getTenantDb = (tenantId) => {
    return prisma.$extends({
      query: {
        $allModels: {
          async findMany({ args, query }) {
            args.where = { ...args.where, tenantId };
            return query(args);
          },
          async create({ args, query }) {
            args.data = { ...args.data, tenantId };
            return query(args);
          }
        }
      }
    });
  };
  ```

### Phase 2: Subscription Entitlements & Guard Middleware
* **Objective:** Enforce module access based on the tenant's subscribed package.
* **Schema Additions:** `SubscriptionPlan`, `TenantSubscription`.
* **Backend Guard Middleware:**
  ```javascript
  // backend/src/middleware/entitlementMiddleware.js
  const requireModule = (moduleKey) => {
    return (req, res, next) => {
      if (!req.tenant || !req.tenant.features.includes(moduleKey)) {
        return res.status(403).json({
          error: `The ${moduleKey} module is not active for your organization.`
        });
      }
      next();
    };
  };
  ```

### Phase 3: Specialized Industry Module Development
* **Objective:** Close functional gaps identified in the multi-industry audit.
* **Tasks:**
  - Build continuous barcode scanner listener for Retail/Supermarket checkout.
  - Implement mandatory batch number and expiry date enforcement for Pharmacy items.
  - Add raw ESC/POS thermal receipt printing over network/USB.

### Phase 4: SaaS Billing Engine & Public Developer Platform
* **Objective:** Enable automated subscription monetization and external integrations.
* **Tasks:**
  - Integrate subscription billing provider (e.g., Stripe Billing, LemonSqueezy, or PayFast Subscriptions).
  - Implement API Key generation with HMAC signature verification.
  - Build asynchronous outbound webhook worker using a lightweight queue (e.g., BullMQ / Redis) for external order sync.

---

## 5. Architectural Assessment Summary

ZOVIK’s core architecture is well-structured, performant, and resilient. Its asynchronous event bus, deterministic fallbacks, and FIFO inventory logic provide a robust foundation. 

Executing the 4-phase multi-tenant migration roadmap will transform ZOVIK into a true commercial multi-tenant SaaS platform while maintaining complete backward compatibility with existing operational deployments.
