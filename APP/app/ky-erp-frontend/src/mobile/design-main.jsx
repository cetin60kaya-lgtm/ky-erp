import React from "react";
import ReactDOM from "react-dom/client";
import DesignViewer from "./DesignViewer.jsx";
import "./mobile.css";

// The public DESEN entry is a separate build document, not a lazy ERP chunk.
// Authentication, permissions and device storage stay in DesignViewer.
const route=window.location.pathname.match(/^\/mobile\/desen(?:\/([A-Za-z0-9_-]{8,80}))?\/?$/i);
if(!route){
  window.location.replace("/mobile/desen");
}else{
  ReactDOM.createRoot(document.getElementById("root")).render(<React.StrictMode><DesignViewer modelId={route[1]||""}/></React.StrictMode>);
}
