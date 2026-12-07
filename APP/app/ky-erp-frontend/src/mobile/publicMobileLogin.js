// Public login transport never reads or alters the administrator session.
export async function publicMobileRequest(apiBase,path,{body,signal}={}){
 if(!["employee-portal/companies","auth/turnstile-config","auth/login"].includes(path))throw Error("Public login route not allowed");
 if((path==="auth/login")!==(body!==undefined))throw Error("Public login method not allowed");
 const controller=new AbortController();
 const abort=()=>controller.abort();
 if(signal?.aborted)abort();else signal?.addEventListener("abort",abort,{once:true});
 const timer=setTimeout(abort,12000);
 try{
  const response=await fetch(apiBase.replace(/\/+$/,"")+"/"+path,{method:body===undefined?"GET":"POST",credentials:"omit",cache:"no-store",headers:body===undefined?{Accept:"application/json"}:{"Content-Type":"application/json",Accept:"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:controller.signal});
  const data=await response.json().catch(()=>null);
  return {ok:response.ok&&data!==null&&data.ok!==false,status:response.status,data,message:data?.error?.message||(!response.ok?"Sunucu isteği tamamlanamadı.":"Yanıt okunamadı.")};
 }catch{return {ok:false,status:0,data:null,message:"Sunucu bağlantısı kurulamadı. Tekrar deneyin."};}
 finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
}
