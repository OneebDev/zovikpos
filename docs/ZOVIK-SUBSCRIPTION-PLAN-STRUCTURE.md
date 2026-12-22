# ZOVIK POS — Modular Subscription Plan Structure & Entitlement Architecture

**Document Type:** Strategic SaaS Packaging Specification & Entitlement Blueprint  
**Version:** 2.0.0 (Post-Audit Corrected Edition)  
**Target Audience:** SaaS Product Managers, Business Strategists, Solutions Architects, Financial Analysts  
**Commercial Pricing Policy:** Strategic tier definitions, feature matrices, and quota limits only. **Specific monetary pricing is intentionally omitted pending empirical market research.**

---

## 1. Modular SaaS Packaging Strategy

To transform ZOVIK from an on-premises single-tenant system into a scalable, high-growth multi-tenant SaaS platform, the packaging model must provide:

1. **Frictionless Entry:** Enable small businesses and single-register shops to adopt core POS capabilities without paying for complex kitchen displays or multi-branch overhead.
2. **Predictable Expansion:** Allow growing multi-station and multi-location businesses to unlock advanced capabilities (e.g., Recipe FIFO tracking, KDS displays, AI forecasting, and OCR invoice digestion) as operational scale dictates.
3. **Decoupled Industry Profiles:** Package hospitality features (KDS, QR ordering, table layouts) separately from general retail and service workflows to maximize value perception across different sectors.

> [!NOTE]
> **Pricing Disclaimer:**  
> The tiers presented below (Starter, Growth, Professional, Enterprise) define functional packaging, feature entitlements, and operational quotas. Actual monetary rates (monthly/annual subscription prices) must be determined following formal customer interviews, willingness-to-pay assessments, and local market competitive benchmarking.

---

## 2. Proposed Strategic Subscription Tiers

```mermaid
flowchart LR
    Tier1["Starter Tier<br/><b>Single Counter</b><br/>Boutiques, Cafes & Kiosks"] 
    --> Tier2["Growth Tier<br/><b>Multi-Station</b><br/>Busy F&B & Growing Retail"]
    Tier2 --> Tier3["Professional Tier<br/><b>Multi-Branch & AI</b><br/>High-Volume & Ghost Kitchens"]
    Tier3 --> Tier4["Enterprise Tier<br/><b>Franchise & Custom</b><br/>Regional Chains & Multi-Unit Groups"]
```

### 2.1 Target Business Personas

| Plan Tier | Target Business Persona | Primary Operational Scope | Entitlement Category |
| :--- | :--- | :--- | :--- |
| **Starter** | Small retail shops, cafes, food kiosks, single-counter bakeries | Fast counter billing, basic product catalog, cash/digital payments, end-of-day sales totals. | Core Platform + Cashier POS |
| **Growth** | Busy casual dining, QSRs, grocery stores, pharmacies (1-2 locations) | Digital KDS kitchen routing, QR table ordering, automated stock balance tracking, supplier receiving. | Full F&B Operations + Basic Stock |
| **Professional** | High-volume restaurants, cloud kitchens, multi-counter retail (up to 3 branches) | Recipe BOM costing, AI prep duration ETA, AI demand forecasting, AI OCR invoice scanning, multi-method split bills. | Advanced Hospitality + AI Intelligence |
| **Enterprise** | Regional restaurant franchises, supermarket chains, multi-unit groups | Unlimited branches, centralized franchise reporting, custom API integrations, dedicated database instance, SLA guarantee. | Full Platform + Unlimited Quotas |

---

### 2.2 Feature Entitlement Matrix

The matrix below maps feature flags against proposed subscription tiers. In the target multi-tenant architecture, these flags are evaluated via backend middleware (`entitlementMiddleware.js`) and reflected dynamically in the client navigation menu.

| Feature Flag Key | Capability Description | Starter | Growth | Professional | Enterprise |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `pos_billing` | Cashier POS, item search, receipt printing | ✅ Included | ✅ Included | ✅ Included | ✅ Included |
| `catalog_variants` | Product categories, variants & modifiers | ✅ Standard (100) | ✅ Advanced (1,000) | ✅ High (10,000) | ✅ Unlimited |
| `multi_payment` | Cash, Card, Split Payments, COD | ✅ Cash / COD | ✅ Full Multi-Method | ✅ Full Multi-Method | ✅ Full Multi-Method |
| `daily_reporting` | Register sales summary & daily revenue | ✅ Standard | ✅ Advanced | ✅ Advanced + Export | ✅ Executive BI |
| `qr_ordering` | Contactless QR table menu & ordering | ❌ Locked | ✅ Included | ✅ Included | ✅ Included (White-label) |
| `table_management`| Table occupancy & floor layout | ❌ Locked | ✅ Included | ✅ Included | ✅ Multi-Floor |
| `kds_station` | Real-time Kitchen Display System (KDS) | ❌ Locked | ✅ 1 Screen | ✅ 3 Screens | ✅ Unlimited |
| `waiter_ordering` | Waiter table ordering mode | ❌ Locked | ✅ Up to 2 Devices | ✅ Up to 5 Devices | ✅ Unlimited |
| `inventory_tracking`| Raw stock & retail inventory balance | ❌ Locked | ✅ Basic Stock | ✅ Full FIFO | ✅ Full FIFO + Batches |
| `recipe_costing` | Recipe BOM, automatic raw ingredient deduction | ❌ Locked | ❌ Locked | ✅ Included | ✅ Included |
| `supplier_receiving`| Supplier directory & manual receiving logs | ❌ Locked | ✅ Manual Receiving | ✅ Full Automation | ✅ Full Automation |
| `ocr_invoices` | AI Multimodal Vision invoice digitization | ❌ Locked | ❌ Locked | ✅ Quota-based | ✅ High Quota |
| `ai_forecasting` | Random Forest demand & kitchen ETA engine | ❌ Locked | ❌ Locked | ✅ Included | ✅ Real-time Auto-tune |
| `audit_logging` | Security audit trail & log history | ❌ Basic | ✅ 30-Day Retention | ✅ 1-Year Retention | ✅ 7-Year Compliance |
| `multi_branch` | Centralized multi-location management | ❌ Single Location | ❌ Single Location | ✅ Up to 3 Locations | ✅ Unlimited Locations |
| `open_api_access` | REST API, Webhooks & ERP connectors (Roadmap)| ❌ Locked | ❌ Locked | ❌ Locked | ✅ Full Access |

---

### 2.3 Proposed Operational Quotas & Resource Limits

| Operational Dimension | Starter Tier | Growth Tier | Professional Tier | Enterprise Tier | Over-Quota Governance Policy |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Physical Branches** | 1 Location | 1 Location | Up to 3 Locations | Unlimited | Block branch creation; prompt upgrade |
| **Concurrent POS Registers**| 1 Terminal | 2 Terminals | 5 Terminals | Unlimited | Add-on license per additional register |
| **Kitchen KDS Displays** | 0 Screens | 1 Screen | 3 Screens | Unlimited | Add-on license per additional KDS screen |
| **Catalog SKUs / Items** | 100 Items | 1,000 Items | 10,000 Items | Unlimited | Soft warning at 90%; block at 100% |
| **Monthly Orders / Bills** | 1,000 Orders | 5,000 Orders | 25,000 Orders | Unlimited | **Never block live checkout;** flag in admin |
| **Staff User Accounts** | 3 Users | 10 Users | 25 Users | Unlimited | Add-on license per additional user seat |
| **AI OCR Invoices Processed**| 0 Invoices | 0 Invoices | 50 Invoices / mo | 500 Invoices / mo | Per-invoice expansion packs |
| **Historical Data Retention**| 90 Days | 1 Year | 3 Years | 7 Years / Permanent | Cold storage archiving for older data |
| **Support SLA** | Standard Web | Standard Email | Priority Support | Dedicated Technical Account Lead | N/A |

---

## 3. Modular A-La-Carte Add-On Packaging

To give businesses flexibility without forcing an immediate full-tier upgrade, specific capabilities can be packaged as modular add-ons:

```mermaid
flowchart TD
    BasePlan["Growth / Professional Base Subscription"]
    BasePlan --> Addon1["Register Expansion Pack<br/>(Additional Concurrent POS Terminal)"]
    BasePlan --> Addon2["KDS Display Pack<br/>(Additional Kitchen Station Screen)"]
    BasePlan --> Addon3["Location Expansion Pack<br/>(Additional Store Branch)"]
    BasePlan --> Addon4["AI Intelligence Booster<br/>(Forecasting + Additional OCR Invoices)"]
    BasePlan --> Addon5["Brand Experience Pack<br/>(Custom Domain & White-Label QR Portal)"]
```

### Proposed Add-On Modules

| Add-On Module | Unit Metric | Eligible Base Plans | Functional Prerequisites | Operational Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Additional POS Terminal** | Per Terminal / Month | Starter, Growth, Pro | `pos_billing` active | Unlocks an additional active cashier device. |
| **Additional KDS Screen** | Per Screen / Month | Growth, Pro | `kds_station` active | Unlocks an additional station kitchen display. |
| **Additional Store Branch** | Per Location / Month | Professional | `multi_branch` active | Unlocks an additional independent branch. |
| **AI Intelligence Pack** | Monthly Subscription | Growth | Requires Growth tier | Unlocks AI demand forecasting & 50 OCR scans/mo. |
| **AI OCR Booster** | Per 100 Invoices | Pro, Enterprise | `ocr_invoices` active | Pre-purchased invoice digitization pack. |
| **White-Label QR Portal** | Monthly Subscription | Growth, Pro | `qr_ordering` active | Removes ZOVIK branding; custom logo & domain. |
| **Developer API & Webhooks**| Monthly Subscription | Professional | Requires Pro tier | Unlocks API keys and outbound event webhooks (Roadmap). |

---

## 4. Industry-Specific Edition Profiles

Upon onboarding, the tenant selects an **Industry Profile** that configures default terminology, active views, and operational parameters:

| Configuration Aspect | Restaurant & F&B Profile | Retail & Supermarket Profile | Pharmacy & Health Profile | Service & Salon Profile |
| :--- | :--- | :--- | :--- | :--- |
| **Primary Order Unit** | Table Dine-in / Takeaway / Delivery | Barcode Counter Checkout | Barcode / Prescription Item | Appointment / Walk-in Station |
| **Active Core Modules** | M01, M02, M04, M05, M06, M07, M08 | M01, M04, M07, M08, M10, M11 | M01, M04, M07, M08, M10, M14 | M01, M04, M08, M09, M11 |
| **Deactivated Modules** | None (Uses complete hospitality suite) | M02 (QR), M05 (KDS), M06 (Tables) | M02 (QR), M05 (KDS), M06 (Tables) | M02 (QR), M05 (KDS), M06 (Tables), M10 |
| **Stock Tracking Mode** | Recipe BOM + Raw Stock + Prepared Stock | 1-to-1 SKU Direct Deduct + Reorder Alert| 1-to-1 SKU + Batch No + Expiry Date | Consumable Supplies + Service Durations |
| **Kitchen Display** | Multi-station KDS with Rounds & ETA | Completely Hidden | Completely Hidden | Staff Station Task Queue |
| **Default Receipt Format**| Guest Check + Kitchen BOT + Final Bill | 80mm / 58mm Barcode Thermal Receipt | Thermal Receipt + Regulatory Tax / Batch | Appointment Summary + Service Tip Receipt |

---

## 5. Subscription Lifecycle, Downgrades & Data Governance

```mermaid
stateDiagram-v2
    [*] --> Trial: 14-Day Full-Featured Trial
    Trial --> Active: Payment Method Added
    Trial --> Expired: Trial Concludes without Card
    
    Active --> Upgraded: Instant Tier Upgrade
    Upgraded --> Active
    
    Active --> GracePeriod: Payment Fails (7-Day Dunning)
    GracePeriod --> Active: Payment Succeeded
    GracePeriod --> Suspended: 7 Days Overdue
    
    Active --> Downgraded: Tier Downgrade (End of Cycle)
    Downgraded --> Active
    
    Suspended --> ReadOnlyArchive: 90-Day Grace Export
    ReadOnlyArchive --> [*]: Data Purged / Anonymized
```

### 5.1 Plan Upgrade Governance
* **Execution:** Immediate activation upon successful payment transaction.
* **Feature Availability:** Newly unlocked feature flags activate immediately in the client UI without requiring database restarts or cache flushes.
* **Billing Adjustment:** Unused credit from the existing tier is prorated and credited toward the upgraded tier.

### 5.2 Plan Downgrade & Feature Deactivation Governance
* **Effective Date:** Downgrades take effect strictly at the **conclusion of the active billing cycle**.
* **Zero Data Loss Guarantee:** If a business downgrades from **Professional** (with Recipe Costing and KDS) to **Starter** (Cashier POS only):
  * Historical recipes, KDS ticket records, and AI forecast logs are **never deleted**.
  * The KDS and Recipe tabs are gracefully hidden from daily navigation menus.
  * Historical financial, sales, and inventory analytics retain complete accuracy.
  * If the business re-upgrades in the future, all custom recipe BOMs and station configurations are restored instantly.

### 5.3 Over-Quota Handling Policy
* **Critical Sales Protection:** If a tenant exceeds their monthly order quota (e.g., exceeds 1,000 orders on Starter), **checkout and bill printing are NEVER blocked**. Running out of transactions during a busy sales rush will never disrupt active customer billing.
* **Managerial Alerting:** An administrative notice appears on the dashboard alerting the owner: *"Your store has reached 105% of its monthly order limit. Please upgrade your plan to maintain uninterrupted analytics."*
* **Hard Caps on Static Resources:** Adding a 2nd branch or 2nd concurrent register is enforced at the controller boundary with an informative modal.

### 5.4 Data Portability & Anti-Lock-In
* Cancelled accounts enter a **90-day read-only export window**.
* Administrators can download a complete data export (Products, Orders, Customers, Inventory Logs) in standard JSON/CSV format.
* Permanent deletion or anonymization occurs only after the 90-day retention window expires.

---

## 6. Implementation Specifications: Database Entitlement Schema

To support this commercial entitlement architecture in SaaS Phase 1, the following additive models are designed for integration into `backend/prisma/schema.prisma`:

```prisma
// Proposed Subscription Plan Model
model SubscriptionPlan {
  id               String               @id @default(uuid())
  code             String               @unique // 'STARTER', 'GROWTH', 'PRO', 'ENTERPRISE'
  name             String
  features         String[]             // Enabled feature flags
  maxBranches      Int                  @default(1)
  maxTerminals     Int                  @default(1)
  maxKdsScreens    Int                  @default(0)
  maxMonthlyOrders Int                  @default(1000)
  maxOcrInvoices   Int                  @default(0)
  subscriptions    TenantSubscription[]
  createdAt        DateTime             @default(now())
  updatedAt        DateTime             @updatedAt
}

// Proposed Active Tenant Subscription Model
model TenantSubscription {
  id                    String           @id @default(uuid())
  tenantId              String           @unique
  planId                String
  plan                  SubscriptionPlan @relation(fields: [planId], references: [id])
  status                String           @default("ACTIVE") // 'TRIAL', 'ACTIVE', 'PAST_DUE', 'CANCELLED'
  currentPeriodStart    DateTime
  currentPeriodEnd      DateTime
  cancelAtPeriodEnd     Boolean          @default(false)
  activeAddons          Json             // Array of active add-on objects: { code, quantity }
  billingCustomerId     String?          // External payment provider customer ID
  billingSubscriptionId String?          // External payment provider subscription ID
  createdAt             DateTime         @default(now())
  updatedAt             DateTime         @updatedAt
}
```

---

## 7. Packaging Summary

By defining tiers through functional entitlements, operational limits, and business scope—while decoupling specific monetary pricing pending market research—ZOVIK establishes an objective foundation for future SaaS commercialization.
