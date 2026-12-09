import express from "express";
import {
  listContacts,
  syncContacts,
  updateWhitelist,
} from "../controllers/contactsController.js";

const router = express.Router();

router.get("/", listContacts);
router.post("/sync", syncContacts);
router.patch("/:id/whitelist", updateWhitelist);

export default router;
