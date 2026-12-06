import "../shared/base.css";
import { adminPaths } from "../../shared/contract";
import { appRoot, linkIdFromLocation } from "../shared/page";

// Placeholder page: the per-link stats view replaces it.
const root = appRoot();
const linkId = linkIdFromLocation();

const heading = document.createElement("h1");
heading.textContent = linkId === null ? "Stats" : `Stats for link ${linkId}`;

const note = document.createElement("p");
note.textContent = "The stats view is not built yet.";

const back = document.createElement("a");
back.href = adminPaths.designer();
back.textContent = "Back to links";

root.append(heading, note, back);
