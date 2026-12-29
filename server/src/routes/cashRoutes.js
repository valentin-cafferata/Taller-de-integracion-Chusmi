import express from "express";
import {
  closeShift,
  createSale,
  getCurrentShift,
  getSale,
  getShift,
  listShifts,
  openShift,
  reactivateSale,
  updateSale,
  voidSale,
} from "../controllers/cashController.js";

const router = express.Router();

router.get("/shifts/current", getCurrentShift);
router.get("/shifts", listShifts);
router.post("/shifts", openShift);
router.get("/shifts/:id", getShift);
router.post("/shifts/:id/close", closeShift);

router.post("/sales", createSale);
router.get("/sales/:id", getSale);
router.put("/sales/:id", updateSale);
router.post("/sales/:id/reactivate", reactivateSale);
router.post("/sales/:id/void", voidSale);

export default router;
