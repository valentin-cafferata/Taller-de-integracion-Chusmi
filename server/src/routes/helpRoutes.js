import express from "express";
import {
  getMessage,
  getOverview,
  listMessages,
} from "../controllers/helpController.js";

const router = express.Router();

router.get("/overview", getOverview);
router.get("/messages", listMessages);
router.get("/messages/:id", getMessage);

export default router;
