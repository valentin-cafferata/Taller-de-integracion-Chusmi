import express from "express";
import {
  listOrders,
  getOrder,
  updateItems,
  approve,
  cancel,
  receive,
} from "../controllers/ordersController.js";

const router = express.Router();

router.get("/", listOrders);
router.get("/:id", getOrder);
router.put("/:id/items", updateItems);
router.post("/:id/approve", approve);
router.post("/:id/cancel", cancel);
router.post("/:id/receive", receive);

export default router;
