import express from "express";
import {
  listQueue,
  processQueue,
  retryQueueItem,
} from "../controllers/syncQueueController.js";

const router = express.Router();

router.get("/", listQueue);
router.post("/process", processQueue);
router.post("/:id/retry", retryQueueItem);

export default router;
