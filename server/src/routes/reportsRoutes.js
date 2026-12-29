import express from "express";
import {
  exportReport,
  getReport,
  listReports,
} from "../controllers/reportsController.js";

const router = express.Router();

router.get("/", listReports);
router.get("/:report/export", exportReport);
router.get("/:report", getReport);

export default router;
