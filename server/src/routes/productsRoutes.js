import express from "express";
import {
  listProducts,
  getProductByEan,
  syncProducts,
  updateProduct,
  createProduct,
  deleteProduct,
} from "../controllers/productsController.js";

const router = express.Router();

router.get("/", listProducts);
router.get("/ean/:code", getProductByEan);
router.post("/", createProduct);
router.post("/sync", syncProducts);
router.put("/:id", updateProduct);
router.delete("/:id", deleteProduct);

export default router;
