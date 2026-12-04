const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const BASE_URL = process.env.ESPOCRM_URL;
const HEADERS = {
  "X-Api-Key": process.env.ESPOCRM_API_KEY,
  "Content-Type": "application/json",
};

async function probarEspoCRM() {
  // 1) LEER productos
  const resGet = await fetch(`${BASE_URL}/CProduct`, { headers: HEADERS });
  if (!resGet.ok) {
    throw new Error(`Error GET: ${resGet.status} ${await resGet.text()}`);
  }

  const data = await resGet.json();
  console.log("Productos encontrados:", data.total);
  console.log(data.list);

  if (data.list.length === 0) {
    console.log("No hay productos cargados para actualizar.");
    return;
  }

  // 2) MODIFICAR stock del primer producto
  const producto = data.list[0];
  const nuevoStock = (producto.currentStock ?? 0) + 5;

  const resPut = await fetch(`${BASE_URL}/CProduct/${producto.id}`, {
    method: "PUT",
    headers: HEADERS,
    body: JSON.stringify({ currentStock: nuevoStock }),
  });

  if (!resPut.ok) {
    throw new Error(`Error PUT: ${resPut.status} ${await resPut.text()}`);
  }

  const actualizado = await resPut.json();
  console.log(
    `Stock actualizado de "${actualizado.name}":`,
    actualizado.currentStock,
  );
}

probarEspoCRM().catch(console.error);
