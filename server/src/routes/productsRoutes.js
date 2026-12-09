import express from "express";
import {
  listProducts,
  getProductByEan,
  syncProducts,
} from "../controllers/productsController.js";

const router = express.Router();

router.get("/", listProducts);
router.get("/ean/:code", getProductByEan);
router.post("/sync", syncProducts);

export default router;
