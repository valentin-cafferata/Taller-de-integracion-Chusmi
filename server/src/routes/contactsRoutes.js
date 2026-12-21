import express from "express";
import {
  listContacts,
  syncContacts,
  updateWhitelist,
  createContact,
  updateContact,
  deleteContact,
} from "../controllers/contactsController.js";

const router = express.Router();

router.get("/", listContacts);
router.post("/", createContact);
router.post("/sync", syncContacts);
router.put("/:id", updateContact);
router.delete("/:id", deleteContact);
router.patch("/:id/whitelist", updateWhitelist);

export default router;
