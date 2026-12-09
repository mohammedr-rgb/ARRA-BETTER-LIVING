# Repository audit: Sales-tab extension

This is a read-only baseline for the requested Sales-tab work. Existing pages and calculations are marked **KEEP AS-IS**; new raw-sheet analytics belong inside the existing Sales page and in isolated `src/lib/v2/` modules. The user requested these additional sheets: `Master PO_Data`, `Insta-Inv`, `Blinkit-Inv`, `Amazon Vendor-Inv`, `Raw Sales -Amazon`, `Raw Sales -Insta`, and `Raw Sales-Blinkit`.

## Existing navigation and sources

| Existing page/tab | Current data source | Existing metrics / logic observed | Decision |
| --- | --- | --- | --- |
| Dashboard | Shared app dataset; Apps Script API with Google Sheets CSV fallback (`14riCGmsLkuomzSETNSITLulbWyl7hono2U4NMRowpdI`, `gid=1664329820`); localStorage cache | Unique PO totals, tonnage, boxes, PO value, status, delivered/RTO counts, delivered tonnage, fill rate, recent POs | KEEP AS-IS |
| Orders | Shared, platform-filtered app dataset | Order/PO rows, status and PO detail navigation | KEEP AS-IS |
| Sales | Legacy subtabs use `1auxWTw7MntZdYHNb8hZZqWvG3WVQ60BS5Jz2-8kYcWE`; `Overall sales`, `Groundnut - Sales`, `Ads Spend`. New raw sources are confirmed on the existing shared workbook `14riCGmsLkuomzSETNSITLulbWyl7hono2U4NMRowpdI` (already used by `src/App.jsx`) | GMV overview, platform mix, city/SKU summaries, ad-spend comparisons. Several monthly KPI values are constants; historical GMV is estimated using fixed net-to-GMV ratios (for example 0.7148/0.7145/0.7149) | EXTEND additively; preserve legacy view and label its assumptions |
| Inventory | Shared app dataset | PO-based inventory/purchase value, quantity, boxes and tonnage; uses helpers in `src/lib/utils.js` and plan logic in `src/lib/productionPlan.ts` | KEEP AS-IS |
| Stock | Own spreadsheet/export plus static JSON/CSV snapshots | Platform inventory/parity and stock summaries | KEEP AS-IS |
| Logistics | `src/lib/logisticsService.js`, spreadsheet `1ISxAO1oyQwNXphmrH2m_le7A8BqDo2IJRJ78jJ1MjZU`, GID `40975194`, plus local shipment data | Logistics shipment KPIs and cost calculations | KEEP AS-IS |
| Dispatch | Shared app dataset | Dispatch / fulfillment status and PO drill-through | KEEP AS-IS |
| Reports | Shared app dataset | Report aggregates and CSV export | KEEP AS-IS |
| Finance | Additional workbook `1d9nQ0YZU6KSmqNSin5zmSUNNAMnugAl0fb32au5JTO8`; GIDs and finance functions in `src/lib/invoiceFin.js` | Invoice/payment matching, master finance and related totals | KEEP AS-IS |
| Performance | Shared app dataset | Transport cost/kg and cost/value %, lead time, PO fill rate, RTO, city fill rate, week comparison | KEEP AS-IS |
| Settings | Local JioMart source configuration | Saved sheet URL, tabs, header rows, and column mappings for the JioMart view | KEEP AS-IS |
| JioMart | Configured read-only workbook `1vocnshtKn8ezovFFsPr-bOkf7vqDIuhX9RXU3YWI2yQ`; `Main Data`, `Payment Data`, `Price working` | Unique shipment net-payable, payout-linked COGS, estimated profit and SKU/item summaries | KEEP AS-IS |

## Shared implementation and fragile points

- `src/App.jsx` owns navigation, the shared PO dataset, platform filtering, common metrics, cache, and fallback loading. Existing route values include `dashboard`, `orders`, `sales`, `inventory`, `stock`, `logistics`, `dispatch`, `reports`, `finance`, `performance`, `settings`, and `jiomart`.
- `src/lib/utils.js` contains CSV parsing, numeric conversion, PO deduplication, purchase field detection, purchase totals and date parsing. Existing pages depend on its current semantics; new business formulas must not silently alter them.
- `src/tabs/SalesTab.jsx` currently fetches only three pre-aggregated/summary tabs. It has a local fetch helper, custom CSV parser, fixed historical KPI values, and inline parsing/formulas. This is the insertion point for a separate raw-sales subview; existing subtabs and formulas must remain unchanged.
- The seven named tabs were verified read-only in workbook `14riCGmsLkuomzSETNSITLulbWyl7hono2U4NMRowpdI`, which the main app already reads. The old Sales workbook ID `1auxWTw7MntZdYHNb8hZZqWvG3WVQ60BS5Jz2-8kYcWE` returned HTTP 401 to a public CSV request and does not contain the new raw tabs; keep its legacy view untouched. JioMart remains a separate workbook.
- Confirmed raw headers: `Raw Sales -Amazon` (`asin`, `itemName`, `orderDay`, `orderMonth`, `orderYear`, `grossSales`, `grossUnits`, `netSales`, `netUnits`, `stateName`, `city`, plus offer/cost fields); `Raw Sales -Insta` (`ORDERED_DATE`, `CITY`, `PRODUCT_NAME`, `ITEM_CODE`, `UNITS_SOLD`, `GMV`, `Final Net`, `State`, plus offer/cost fields); `Raw Sales-Blinkit` (`item_id`, `SKU`, `date`, `qty_sold`, `mrp`, `Invoice value`, `Net`, `Final Net`, plus offer/cost fields). Repeated headers are embedded lower in some exported rows and must be filtered in memory.
- Confirmed inventory headers: `Insta-Inv` (`Date`, `City`, `SkuCode`, `SkuDescription`, `DaysOnHand`, `PotentialGmvLoss`, `OpenPoQuantity`, `WarehouseQtyAvailable`, `Stock Value ₹`, cost fields); `Blinkit-Inv` (`created_at`, `item_id`, `item_name`, backend/frontend inventory quantities, `City`, inventory values); `Amazon Vendor-Inv` (`Date`, `ASIN`, `Product Title`, sellable/unsellable units, aged 90+ units, open purchase order quantity, fill and OOS fields). `Master PO_Data` has PO/receipt/payment columns including `Platform`, `Product`, `PO Qty`, `Delivered QTY`, `Unit Cost`, `PO Value with Tax`, status, date, and payment fields.
- Existing Sales aliases are inconsistent (`Instamart`, `Amazon`, `Blinkit`). The requested extension should normalize `Insta`/`Instamart` to **Swiggy Instamart**, Amazon variants to **Amazon Vendor**, and Blinkit/Grofers to **Blinkit** only within the new raw-sales model.
- No supplied Sales regression fixtures or unit-test suite were found in the listed repository scripts. Existing scripts are mostly one-off sheet inspection/verification tools. Before changing legacy Sales behavior, capture its current computed outputs; the new raw view should not replace those outputs.
- Google Sheets access is browser-side, read-only, and uses CSV export endpoints. No server-side secrets are needed. Hardcoded IDs/ranges in existing non-Sales pages are preserved by this scoped request.

## Scoped implementation assumption

The adapted request is to add a raw-data analytics workspace **inside the existing Sales tab**, driven by the seven named tabs, without adding navigation pages or changing any existing tab. Initial additive scope: config-driven sheet registry and header mapping, platform-wise net sales/units/ASP and period comparisons, SKU/platform performance, and inventory/PO context where the supplied raw fields support it. Missing source fields must display as unavailable instead of being inferred. The larger Operations, Forecasting, Finance, Growth, and Command Center modules from the pasted specification are outside this Sales-tab-only change.
