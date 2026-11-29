import {useCallback,useRef,useState} from "react";
import {readProductionDraft,writeProductionDraft} from "./productionDraftJournal";
const storage=()=>{try{return window.sessionStorage;}catch{return null;}};
// The parent keys the component by authenticated user and tenant. Updates are synchronous
// before sending any request, including the full payload and original row identity.
export function useProductionDraft(key){
  const [initial]=useState(()=>readProductionDraft(storage(),key));
  const [draft,setDraft]=useState(initial.draft);
  const [storageError,setStorageError]=useState(initial.blocked);
  const ref=useRef(initial.draft);
  const update=useCallback((fn,required=false)=>{
    if(initial.blocked){setStorageError(true);return false;}
    const next=typeof fn==="function"?fn(ref.current):fn;
    const ok=writeProductionDraft(storage(),key,next);
    setStorageError(!ok);
    if(required&&!ok)return false;
    ref.current=next;setDraft(next);return ok;
  },[initial.blocked,key]);
  return {draft,update,storageError,blocked:initial.blocked};
}
