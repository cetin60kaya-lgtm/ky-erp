import React from "react";
import DesignReleaseNotice from "./DesignReleaseNotice.jsx";
import ReactDOM from "react-dom/client";
import DesignViewer from "./DesignViewer.jsx";
import {designEntryRoute} from "./designEntry.js";
import "./mobile.css";

// No redirect/reload loop: a legacy Cloudflare clean URL is normalized in
// the current document. QR model IDs remain in the canonical route.
const route=designEntryRoute(window.location.pathname);
const root=ReactDOM.createRoot(document.getElementById("root"));
if(!route){
  root.render(<main style={{padding:24,fontFamily:"system-ui"}}><h1>KY DESEN</h1><p>Geçersiz model bağlantısı.</p><a href="/mobile/desen">Modelleri aç</a></main>);
}else{
  if(window.location.pathname!==route.canonicalPath)window.history.replaceState(window.history.state,"",route.canonicalPath+window.location.search+window.location.hash);
  root.render(<React.StrictMode><DesignReleaseNotice/><DesignViewer modelId={route.modelId}/></React.StrictMode>);
}
