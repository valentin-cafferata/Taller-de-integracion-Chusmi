import express from "express";
import {
  listOrders,
  getOrder,
  updateItems,
  approve,
  cancel,
} from "../controllers/ordersController.js";

const router = express.Router();

router.get("/", listOrders);
router.get("/:id", getOrder);
router.put("/:id/items", updateItems);
router.post("/:id/approve", approve);
router.post("/:id/cancel", cancel);

export default router;
