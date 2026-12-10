(()=>{
  const ANDROID=/Android/i.test(String(navigator.userAgent||""));
  const IOS=/iPhone|iPad|iPod/i.test(String(navigator.userAgent||""))||(String(navigator.platform||"")==="MacIntel"&&Number(navigator.maxTouchPoints||0)>1);
  const DESKTOP=!ANDROID&&!IOS;
  const ORIGIN="https://security.kyerp.net";
  const PATH="/guvenlik/";
  const PENDING_KEY="kyerp-security-fresh-enrollment-v3";
  const INSTALL_TIMEOUT_MS=8000;
  const PROMPT_WAIT_MS=1500;
  let deferredPrompt=null;
  let preparePromise=null;
  let installRequestInFlight=false;
  let promptFallbackTimer=null;
  const promptWaiters=new Set();
  const qs=(selector)=>document.querySelector(selector);
  const standalone=()=>Boolean(window.matchMedia?.("(display-mode: standalone)")?.matches||navigator.standalone===true);
  const withTimeout=(promise,ms,message)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error(message)),ms))]);

  function capturePendingEnrollment(){
    try{
      const url=new URL(location.href);
      const id=String(url.searchParams.get("enrollmentId")||"").trim();
      const token=String(url.searchParams.get("enrollmentToken")||"").trim();
      const mode=String(url.searchParams.get("mode")||"").trim();
      if(id&&token){
        localStorage.setItem(PENDING_KEY,JSON.stringify({id,token,mode,savedAt:Date.now()}));
        url.searchParams.delete("enrollmentId");
        url.searchParams.delete("enrollmentToken");
        url.searchParams.delete("mode");
        history.replaceState({},"",url.pathname+url.search+url.hash);
      }
    }catch{}
  }

  function canonicalInstallUrl(){
    const url=new URL(PATH,ORIGIN);
    url.searchParams.set("install","1");
    url.searchParams.set("platform","android");
    url.searchParams.set("chrome","1");
    return url;
  }

  function installOnly(){
    document.documentElement.classList.add("ky-install-only");
    qs("#setupPanel")?.classList.add("hidden");
    qs("#appPanel")?.classList.add("hidden");
    qs("#installPanel")?.classList.remove("hidden");
    qs("#androidInstallNote")?.classList.remove("hidden");
  }

  function setUi(text,buttonText="KY Güvenlik'i Yükle",disabled=false){
    installOnly();
    const state=qs("#installStateText");
    const button=qs("#installButton");
    if(state)state.textContent=text;
    if(button){button.classList.toggle("hidden",!buttonText);if(buttonText)button.textContent=buttonText;button.disabled=disabled;}
  }

  function clearPromptFallback(){
    if(promptFallbackTimer!==null){clearTimeout(promptFallbackTimer);promptFallbackTimer=null;}
  }

  function showChromeHandoff(){
    clearPromptFallback();
    setUi("Kuruluma devam etmek için aşağıdaki düğmeye dokun. KY Güvenlik tam Google Chrome'da açılacak.","Chrome'da Devam Et");
  }

  function showReadyUi(){
    clearPromptFallback();
    if(deferredPrompt){
      setUi("Hazır. Android'in kendi kurulum penceresini açmak için düğmeye dokun.","KY Güvenlik'i Yükle");
      return;
    }
    setUi("Chrome kurulum hazırlığını tamamlıyor. Düğmeye dokun; Android penceresi açılmazsa Chrome menüsü ⋮ → Uygulamayı yükle / Ana ekrana ekle yolunu kullan.","KY Güvenlik'i Yükle");
  }

  function showChromeMenuFallback(){
    clearPromptFallback();
    setUi("Android kurulum penceresi açılmadı. Chrome sağ üst ⋮ menüsünden ‘Uygulamayı yükle’ veya ‘Ana ekrana ekle’yi seç. İstersen tekrar deneyebilirsin.","Tekrar Dene");
  }

  function schedulePromptFallback(){
    clearPromptFallback();
    if(deferredPrompt||standalone())return;
    promptFallbackTimer=setTimeout(()=>{
      promptFallbackTimer=null;
      if(!deferredPrompt&&!standalone()&&!installRequestInFlight)showChromeMenuFallback();
    },PROMPT_WAIT_MS);
  }

  function openFullChrome(){
    const url=canonicalInstallUrl();
    const fallback=encodeURIComponent(url.href);
    const intent=`intent://${url.host}${url.pathname}${url.search}#Intent;scheme=https;package=com.android.chrome;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=${fallback};end`;
    try{location.href=intent}catch{location.href=url.href}
  }

  async function migrateLegacyWorkers(){
    if(!("serviceWorker" in navigator))return;
    const registrations=await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map(async(registration)=>{
      let scopePath="";
      let scriptPath="";
      try{scopePath=new URL(registration.scope).pathname}catch{}
      try{scriptPath=new URL((registration.active||registration.waiting||registration.installing)?.scriptURL||"",location.origin).pathname}catch{}
      const legacyScope=["/","/security/","/ky-guvenlik/","/ky-guvenlik-recover/"].includes(scopePath);
      const legacyScript=["/sw.js","/security/sw.js","/ky-guvenlik/sw.js","/ky-guvenlik-recover/sw.js"].includes(scriptPath);
      if(!legacyScope&&!legacyScript)return;
      try{(await registration.getNotifications()).forEach((notification)=>notification.close())}catch{}
      try{await registration.unregister()}catch{}
    }));
    const keys=await caches.keys().catch(()=>[]);
    await Promise.all(keys.filter((key)=>
      ["kyerp-security-static","kyerp-security-static-v2","kyerp-security-static-v3"].includes(key)||
      key.startsWith("kyerp-security-shell-")||
      key.startsWith("kyerp-ky-guvenlik-shell-")
    ).map((key)=>caches.delete(key)));
  }

  function prepareInstall(){
    if(preparePromise)return preparePromise;
    preparePromise=(async()=>{
      try{await withTimeout(migrateLegacyWorkers(),INSTALL_TIMEOUT_MS,"Eski güvenlik sürümü temizlenemedi.")}catch(error){console.warn("KY Security legacy cleanup:",error)}
      if(!("serviceWorker" in navigator))return null;
      try{
        const registration=await withTimeout(navigator.serviceWorker.register("/guvenlik/sw.js",{scope:PATH,updateViaCache:"none"}),INSTALL_TIMEOUT_MS,"Güvenlik servisi zamanında hazırlanamadı.");
        try{await withTimeout(registration.update(),INSTALL_TIMEOUT_MS,"Güncelleme zaman aşımına uğradı.")}catch{}
        const candidate=registration.installing||registration.waiting;
        if(candidate&&candidate.state!=="activated"){
          await withTimeout(new Promise((resolve)=>{const done=()=>{if(["activated","redundant"].includes(candidate.state)){candidate.removeEventListener("statechange",done);resolve(true)}};candidate.addEventListener("statechange",done);done()}),INSTALL_TIMEOUT_MS,"Yeni güvenlik servisi etkinleşemedi.").catch(()=>false);
        }
        return registration;
      }catch(error){console.warn("KY Security service worker:",error);return null;}
    })();
    return preparePromise;
  }

  function signalPromptReady(){for(const resolve of Array.from(promptWaiters)){try{resolve(true)}catch{}}promptWaiters.clear();}
  function waitForPrompt(){
    if(deferredPrompt)return Promise.resolve(true);
    return new Promise((resolve)=>{
      let finished=false;
      const done=(value)=>{if(finished)return;finished=true;clearTimeout(timer);promptWaiters.delete(done);resolve(value)};
      const timer=setTimeout(()=>done(false),PROMPT_WAIT_MS);
      promptWaiters.add(done);
    });
  }

  async function requestInstall(){
    if(standalone()||installRequestInFlight)return;
    installRequestInFlight=true;
    clearPromptFallback();
    try{
      await prepareInstall();
      if(!deferredPrompt)await waitForPrompt();
      if(!deferredPrompt){showChromeMenuFallback();return;}
      const prompt=deferredPrompt;
      deferredPrompt=null;
      await prompt.prompt();
      const choice=await withTimeout(prompt.userChoice,INSTALL_TIMEOUT_MS,"Kurulum yanıtı alınamadı.").catch(()=>null);
      if(choice?.outcome==="accepted")setUi("Kurulum onaylandı. Android tamamladığında ana ekrandaki KY Güvenlik ikonunu aç.","Kurulum Tamamlanıyor",true);
      else {setUi("Kurulum tamamlanmadı. Yeniden denemek için düğmeye dokun.","Tekrar Dene");schedulePromptFallback();}
    }catch(error){console.warn("KY Security install prompt:",error);showChromeMenuFallback();}
    finally{installRequestInFlight=false;}
  }

  window.KYSecurityInstaller={revision:"fresh-v3-20260923-install-handoff",isBrowserInstall:()=>(ANDROID||DESKTOP)&&!standalone(),requestInstall,prepareInstall,openFullChrome};
  capturePendingEnrollment();
  if(standalone()){
    try{const url=new URL(location.href);for(const key of ["install","platform","browser","chrome"])url.searchParams.delete(key);history.replaceState({},"",url.pathname+url.search+url.hash)}catch{}
    return;
  }
  if(DESKTOP){
    // The PC is an ERP client, not a new trusted phone. Keep the same app ID and scope.
    let desktopPrompt=null;
    const desktopUi=()=>{
      const title=qs("#installTitle"),copy=qs("#installCopy"),state=qs("#installStateText"),button=qs("#installButton");
      qs("#installPanel")?.classList.remove("hidden");
      qs("#desktopInstallNote")?.classList.remove("hidden");
      qs("#androidInstallNote")?.classList.add("hidden");
      if(title)title.textContent="KYERP PRO — Bilgisayara Kur";
      if(copy)copy.textContent="Mevcut hesabınızla güvenli ERP girişi. Telefon eşleştirmesi değiştirilmez.";
      if(state)state.textContent=desktopPrompt?"Uygulama kuruluma hazır.":"Chrome veya Edge menüsünden uygulamayı yükleyebilir, ya da web çalışma alanını açabilirsiniz.";
      if(button){button.classList.toggle("hidden",!desktopPrompt);button.disabled=false;button.textContent="KYERP PRO Kur";}
    };
    window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();desktopPrompt=event;desktopUi()});
    window.addEventListener("appinstalled",()=>{desktopPrompt=null;desktopUi();const state=qs("#installStateText");if(state)state.textContent="Kurulum tamamlandı. KYERP PRO simgesinden açın."});
    const attachDesktop=()=>{
      desktopUi();
      qs("#installButton")?.addEventListener("click",async event=>{
        event.preventDefault();event.stopImmediatePropagation();
        const prompt=desktopPrompt;desktopPrompt=null;if(!prompt)return;
        try{await prompt.prompt();const choice=await prompt.userChoice;desktopUi();const state=qs("#installStateText");if(state&&choice?.outcome==="accepted")state.textContent="Kurulum onaylandı. Tarayıcının tamamlamasını bekleyin.";}catch{desktopUi()}
      },{capture:true});
      // Do not unregister any existing workers or enroll a device on PC.
      if("serviceWorker" in navigator)navigator.serviceWorker.register("/guvenlik/sw.js",{scope:PATH,updateViaCache:"none"}).catch(()=>{});
    };
    if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",attachDesktop,{once:true});else attachDesktop();
    return;
  }
  if(!ANDROID)return;

  window.addEventListener("beforeinstallprompt",(event)=>{
    event.preventDefault();
    deferredPrompt=event;
    clearPromptFallback();
    signalPromptReady();
    if(!standalone())showReadyUi();
  });
  window.addEventListener("appinstalled",()=>{
    deferredPrompt=null;
    clearPromptFallback();
    setUi("Kurulum tamamlandı. Ana ekrandaki KY Güvenlik ikonundan aç.","Kurulum Tamamlandı",true);
  });

  function attach(){
    if(standalone())return;
    installOnly();
    const chromeRequested=new URL(location.href).searchParams.get("chrome")==="1";
    const button=qs("#installButton");
    if(!chromeRequested){
      showChromeHandoff();
      if(button)button.addEventListener("click",(event)=>{event.preventDefault();event.stopImmediatePropagation();openFullChrome()},{capture:true});
      return;
    }
    showReadyUi();
    if(button)button.addEventListener("click",(event)=>{event.preventDefault();event.stopImmediatePropagation();void requestInstall()},{capture:true});
    void prepareInstall();
    schedulePromptFallback();
  }

  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",attach,{once:true});
  else attach();
})();
