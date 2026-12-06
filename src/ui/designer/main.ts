import "../shared/base.css";
import QRCodeStyling from "qr-code-styling";
import { appRoot } from "../shared/page";

// Placeholder page: the link list, the form and the designer replace it. It
// renders one code so the build proves the QR library bundles for the browser.
const root = appRoot();

const heading = document.createElement("h1");
heading.textContent = "QR Redirector";

const note = document.createElement("p");
note.textContent = "The link list and designer are not built yet.";

const preview = document.createElement("div");
preview.id = "preview";

root.append(heading, note, preview);

new QRCodeStyling({
  width: 240,
  height: 240,
  type: "svg",
  data: window.location.origin,
}).append(preview);
