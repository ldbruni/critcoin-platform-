// The live site. Loaded by index.js for every URL outside /archive.
//
// Import order is load-bearing: App imports the theme stylesheets, and they
// must land before bootstrap.css so bootstrap keeps winning the same
// element-selector ties. See styles/TOKENS.md, "Cascade".
import App from "./App";
import "bootstrap/dist/css/bootstrap.css";
import "./mobile-fix.css";

export default App;
