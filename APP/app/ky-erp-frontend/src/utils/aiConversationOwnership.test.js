import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=(path)=>readFileSync(new URL(path,import.meta.url),"utf8");
test("the first Assistant send omits the ID, and uses only the returned ID for resume",()=>{
 const ui=source("../pages/modules/AiAssistantPage.jsx");
 assert.match(ui,/conversationId: conversationId \|\| undefined/);
 assert.match(ui,/setConversationId\(response.conversationId\)/);
 assert.match(ui,/setConversationId\(""\); setMessages\(\[\]\); setConversations\(\[\]\)/);
});
test("personal history lookups stay explicitly tenant-scoped and UI cache is also actor scoped",()=>{
 const ui=source("../pages/modules/AiAssistantPage.jsx"),api=source("../services/aiApi.js");
 for(const method of ["getAiConversations(companySlug)","getAiConversation(id, companySlug)","deleteAiConversation(id, companySlug)"])assert.ok(ui.includes(method));
 assert.match(ui,/historyScope=JSON.stringify\(\[companySlug,String\(user\?\.id/);
 assert.match(ui,/historyScopeRef\.current!==historyScope/);
 assert.match(api,/apiGet\("\/ai\/conversations", \{ mainCompanySlug \}, \{ forceFresh:true \}\)/);
 assert.match(ui,/Önceki kayıtlar silinmedi/);
});
