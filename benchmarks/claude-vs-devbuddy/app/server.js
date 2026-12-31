const http = require("node:http");
const { createRouter } = require("./lib/router");
const { knownVisitor } = require("./lib/visitor");
const { ready } = require("./db");

const app = createRouter();
app.use(knownVisitor);

app.get("/health", async () => ({ ok: true }));
app.get("/products/:id", require("./pages/product").product);
app.get("/categories/:id", require("./pages/category").category);
app.get("/search", require("./pages/search").search);
app.get("/customers/:id/orders", require("./pages/orders").customerOrders);
app.get("/reports/sales", require("./pages/report").salesReport);
app.get("/quote/:id", require("./pages/quote").quote);
app.post("/stock-moves", require("./pages/stock").moveStock);
app.post("/supplier-prices", require("./pages/quote").newSupplierPrice);

const port = Number(process.env.PORT ?? 3000);
ready.then(() => http.createServer(app.handle).listen(port, () => console.log(`Corner shop on http://localhost:${port}`)));
