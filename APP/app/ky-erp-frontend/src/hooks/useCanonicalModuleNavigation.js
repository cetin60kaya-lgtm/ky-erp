import {useEffect,useMemo,useState} from "react";
import {useAuth} from "../context/AuthContext";
import {MODULES} from "../app/moduleRegistry";
import {canonicalVisibleModules,isAuditNavigationAccount} from "../app/roleModuleNavigation";
import {getSystemSentinelAccess} from "../services/systemSentinelApi";

export function useCanonicalModuleNavigation({enabled=true}={}) {
  const {user,isAuthenticated,hasModule}=useAuth();
  const [access,setAccess]=useState(null);
  const scope=isAuthenticated&&user?.id?String(user.id)+"|"+String(user.role||""):"";
  useEffect(()=>{
    if(!enabled||!scope){setAccess(null);return undefined;}
    let active=true;
    getSystemSentinelAccess()
      .then(data=>{if(active)setAccess({scope,hasAccess:data?.hasAccess===true})})
      .catch(()=>{if(active)setAccess({scope,hasAccess:false})});
    return()=>{active=false};
  },[enabled,scope]);
  // Old access belongs to the old user, never the newly logged-in account.
  const sentinelAccess=Boolean(enabled&&scope&&access?.scope===scope&&access.hasAccess);
  return useMemo(()=>({
    visibleModules:enabled&&isAuthenticated?canonicalVisibleModules(MODULES,{user,hasModule,sentinelAccess}):[],
    isAuditAccount:isAuditNavigationAccount(user),
  }),[enabled,isAuthenticated,user,hasModule,sentinelAccess]);
}
