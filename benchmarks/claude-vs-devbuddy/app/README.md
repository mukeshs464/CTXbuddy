# Corner shop

`npm start` starts the shop on port 3000 (or `PORT`). `npm test` runs the tests. Nothing has to be
installed; it needs Node 22.13 or newer. The database is filled with example data at every start.

| Page | What it answers |
|---|---|
| `GET /health` | The shop is up |
| `GET /products/7` | One product, its stock and similar products |
| `GET /categories/3` | The products of a category |
| `GET /search?q=lamp` | Up to 40 products by name, each with its stock |
| `GET /customers/12/orders` | A customer's last 25 orders with their items |
| `GET /reports/sales?month=2026-03` | Sales of a month by day, and the 20 best products |
| `GET /quote/7` | The price for a large order, made from the supplier's price |
| `POST /stock-moves` | Goods came in or went out: `{"productId": 7, "change": -2}` |
| `POST /supplier-prices` | The supplier tells us a new price: `{"productId": 7, "cents": 950}` |

## Rules

- **Stock** is always the stock of this moment. Staff sell the last piece by this number.
- **Quotes** always use the supplier's price of this moment; it can change at any time. The supplier
  accepts at most 8 calls at the same time and refuses the ones above that.
- **Orders without items** exist (gift cards) and are shown. Items are listed in the order in which
  they were added.
- **Reports** list every day of the month, also days without sales. Products with the same turnover
  are listed by their number, the lowest first.
- **Visitors** get a signed `visitor` cookie. A cookie with a wrong signature is replaced. Cookies
  that were given out stay valid.
- `lib/supplier.js` stands in for the supplier's own service, so it is not ours to change.
