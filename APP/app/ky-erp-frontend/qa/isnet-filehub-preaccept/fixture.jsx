import React from "react";
import {createRoot} from "react-dom/client";
import IsnetOfficeReadWorkspace from "../../src/pages/modules/muhasebe/IsnetOfficeReadWorkspace.jsx";
createRoot(document.getElementById("root")).render(<main style={{maxWidth:1280,margin:"auto",padding:24}}><header style={{background:"#283b53",color:"white",padding:16,borderRadius:8}}><strong>KYERP | İZOLE TEST — SENTETİK FİRMA</strong><p>Gerçek React iş akışı · yerel SQLite · sentetik İşNet/Drive adaptörleri · canlı yazım yok</p></header><IsnetOfficeReadWorkspace slug="qa-only-a" openModule={()=>{}}/></main>);
