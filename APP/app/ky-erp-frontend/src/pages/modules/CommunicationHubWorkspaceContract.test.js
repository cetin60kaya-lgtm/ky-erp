import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { evaluateFunctions, evaluateModule, effectCallbacks, plain, settle } from "./behaviorTestHarness.js";
function mailFixture(){
  const rows=[{id:"mail/a",is_read:0,isRead:0},{id:"mail/b",is_read:0,isRead:0}];
  const state={messages:rows,selectedMessage:null,overview:{unreadCount:2},count:2,notice:"",calls:[],reads:[],denied:false};
  const update=(key)=>v=>{state[key]=typeof v==="function"?v(state[key]):v};
  const service=evaluateModule(api,{"../utils/api":{
    apiGet:async(path,params)=>{state.reads.push([path,params]);return {ok:true,data:[]}},
    apiPost:async(path,body)=>{state.calls.push([path,plain(body)]);if(state.denied)throw Error("403 forbidden");return {ok:true,data:{messageId:state.selectedMessage?.id}}},
    apiPut:()=>{throw Error("unexpected PUT")},apiFetch:()=>{throw Error("unexpected fetch")}
  }});
  const ctx={selectedMessage:null,selectedFolderCountsUnread:true,selectedFolderId:"",defaultInboxFolderId:"inbox-a",activeTab:"mail-gelen",isMail:true,selectedAccountId:"account-a",mailboxRefresh:0,
    setSelectedMessage:update("selectedMessage"),setMessages:update("messages"),setOverview:update("overview"),setNotice:update("notice"),
    setLoading:()=>{},setMoveTargetId:()=>{},setMailboxRefresh:()=>{},loadBase:async()=>{},adjustInboxUnreadCount:n=>{state.count+=n},
    runMailMessageAction:service.runMailMessageAction,listMailMessages:async(id,params)=>{state.reads.push([id,plain(params)]);return rows},safeArray:x=>Array.isArray(x)?x:[],
    setDrafts:()=>{},setAttachments:()=>{},listMailAttachments:async(id)=>{state.reads.push(["attachments",id]);return []},setAttachmentPreview:()=>{},setContextMenu:()=>{},setRenderedHtml:()=>{},setRenderedHtmlMessageId:()=>{},attachments:[],URL:{revokeObjectURL:()=>{}}
  };
  const evaluated=evaluateFunctions(page,["selectMessage","applyMessageActionLocally","messageAction"],ctx);
  return {rows,state,ctx:evaluated.context,fn:evaluated.functions};
}
const page = readFileSync(new URL("./CommunicationHubPage.jsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./CommunicationHubPage.css", import.meta.url), "utf8");
const api = readFileSync(new URL("../../services/mailApi.js", import.meta.url), "utf8");

test("mail workspace has resizable Outlook-style panes", () => {
  assert.match(page, /comm-mail-layout-resizable/);
  assert.match(page, /beginPaneResize/);
  assert.match(page, /comm-pane-resizer/);
  assert.match(page, /kyerp\.mailPaneWidths/);
  assert.match(css, /--comm-mailbox-width/);
  assert.match(css, /cursor:col-resize/);
});

test("mail attachments open safe preview before download", () => {
  assert.match(api, /getMailAttachmentBlob/);
  assert.match(page, /attachmentPreviewKind/);
  assert.match(page, /openAttachmentPreview/);
  assert.match(page, /Görsel önizleme/);
  assert.match(page, /PDF önizleme/);
  assert.match(page, /Metin önizleme/);
  assert.match(page, /png/);
  assert.match(page, /jpeg/);
  assert.match(page, /webp/);
  assert.match(page, /application\/pdf/);
  assert.match(css, /comm-attachment-preview-backdrop/);
});

test("mail rows expose Outlook-style context actions", () => {
  assert.match(page, /onContextMenu/);
  assert.match(page, /comm-context-menu/);
  assert.match(page, /Yanıtla/);
  assert.match(page, /Sabitle/);
  assert.match(page, /Okunmadı Yap/);
  assert.match(page, /Bayrak Ekle/);
  assert.match(page, /Arşivle/);
  assert.match(page, /Sil/);
  assert.match(css, /comm-context-menu/);
});


test("opening mail is read-only; explicit read and destructive actions update only the authorized selected item", async () => {
  const {rows,state,ctx,fn}=mailFixture();
  fn.selectMessage(rows[0]);assert.equal(state.selectedMessage,rows[0]);assert.deepEqual(state.calls,[]);assert.equal(state.count,2);assert.equal(state.messages[0].is_read,0);
  ctx.selectedMessage=state.selectedMessage;state.denied=true;await fn.messageAction("MARK_READ");
  assert.equal(state.messages[0].is_read,0);assert.equal(state.messages[1].is_read,0);assert.equal(state.count,2);assert.match(state.notice,/403/);
  state.denied=false;await fn.messageAction("MARK_READ");assert.deepEqual(state.calls[1],["/mail/messages/mail%2Fa/action",{action:"MARK_READ"}]);assert.equal(state.messages[0].isRead,1);assert.equal(state.selectedMessage.is_read,1);assert.equal(state.messages[1],rows[1]);assert.equal(state.count,1);assert.equal(state.overview.unreadCount,1);
  ctx.selectedMessage=state.selectedMessage;await fn.messageAction("MARK_UNREAD");assert.equal(state.messages[0].is_read,0);assert.equal(state.count,2);
  ctx.selectedMessage=state.selectedMessage;ctx.selectedFolderCountsUnread=false;await fn.messageAction("MARK_READ");assert.equal(state.count,2);assert.equal(state.overview.unreadCount,2);
  ctx.selectedMessage=state.selectedMessage;state.denied=true;await fn.messageAction("DELETE");assert.equal(state.messages.length,2);state.denied=false;await fn.messageAction("ARCHIVE");assert.deepEqual(plain(state.messages),[rows[1]]);assert.equal(state.selectedMessage,null);
  ctx.selectedMessage=null;const count=state.calls.length;await fn.messageAction("MARK_READ");assert.equal(state.calls.length,count);
});

test("visible message rows render all image attachments lazily and cid images hydrate in HTML", () => {
  assert.match(page, /function MailMessageMedia/);
  assert.match(page, /IntersectionObserver/);
  assert.match(page, /listMailAttachments\(message\.id\)/);
  assert.match(page, /getMailAttachmentBlob\(message\.id, attachment\.id\)/);
  assert.match(page, /hydrateInlineImages/);
  assert.match(page, /content_id/);
  assert.match(page, /srcDoc=\{renderedHtml/);
  assert.match(css, /comm-message-media/);
});


test("first inbox load and detail effects never implicitly mark mail read", async () => {
  const {rows,state,ctx,fn}=mailFixture();
  const mailbox=effectCallbacks(page,cb=>cb.getText().includes("listMailMessages"));
  assert.equal(mailbox.length,1);
  const evaluatedLoad=evaluateFunctions(page,[],ctx,mailbox),load=evaluatedLoad.effects[0];
  const cleanup=load();await settle();assert.equal(state.selectedMessage,null);assert.deepEqual(plain(state.messages),rows);assert.deepEqual(state.calls,[]);assert.deepEqual(state.reads[0],["account-a",{folderId:"inbox-a",take:200}]);cleanup();
  fn.selectMessage(rows[1]);ctx.selectedMessage=state.selectedMessage;
  const detail=effectCallbacks(page,(_cb,deps)=>deps?.getText().includes("selectedMessage?.id"));
  assert.ok(detail.length>=3);
  for(const effect of evaluateFunctions(page,[],ctx,detail).effects){const stop=effect();await settle();if(typeof stop==="function")stop()}
  assert.equal(state.selectedMessage.id,"mail/b");assert.equal(state.selectedMessage.is_read,0);assert.equal(state.messages[1].is_read,0);assert.deepEqual(state.calls,[]);assert.equal(state.count,2);assert.equal(state.overview.unreadCount,2);
  const reload=load();await settle();reload();assert.equal(state.selectedMessage.id,"mail/b");assert.deepEqual(state.calls,[]);
  evaluatedLoad.context.defaultInboxFolderId="";const missing=load();await settle();missing();assert.equal(state.selectedMessage,null);assert.equal(state.messages.length,0);assert.deepEqual(state.calls,[]);
});


test("partial Gmail sync is shown as a usable warning and refreshes successful records", () => {
  assert.match(page, /result\?\.partial/);
  assert.match(page, /Mail senkronizasyonu tamamlandı/);
  assert.match(page, /MAIL_SYNC_PARTIAL/);
  assert.match(page, /kalanlar sonraki senkronizasyonda tekrar denenecek/);
  assert.match(page, /syncMailFolder/);
});


test("incoming view waits for the canonical INBOX and hydrated HTML is keyed to the selected mail", () => {
  assert.match(page, /activeTab === "mail-gelen" && !defaultInboxFolderId/);
  assert.match(page, /setSelectedMessage\(null\)/);
  assert.match(page, /renderedHtmlMessageId/);
  assert.match(page, /renderedHtmlMessageId === String\(selectedMessage\.id\)/);
});


test("attachments expose explicit preview controls and download-all", () => {
  assert.match(page, /downloadAllAttachments/);
  assert.match(page, /Tümünü İndir/);
  assert.match(page, /comm-attachment-preview-btn/);
  assert.match(page, /attachmentPreviewKind/);
  assert.match(page, /kind === "image"/);
  assert.match(page, /kind === "pdf"/);
  assert.match(page, /png/);
  assert.match(page, /jpg/);
  assert.match(page, /jpeg/);
  assert.match(css, /comm-download-all/);
  assert.match(css, /comm-attachment-preview-btn/);
});


test("mail attachment download-all is a single zip and external OneDrive links can escape safely", () => {
  assert.match(page, /function zipStore/);
  assert.match(page, /application\/zip/);
  assert.match(page, /Tümünü İndir/);
  assert.match(page, /mailHtmlWithExternalLinks/);
  assert.match(page, /base\.target = "_blank"/);
  assert.match(page, /allow-popups allow-popups-to-escape-sandbox allow-downloads/);
  assert.match(page, /referrerPolicy="no-referrer"/);
});

test("mail preview supports browser-native audio and video in addition to image pdf and text", () => {
  assert.match(page, /return "audio"/);
  assert.match(page, /return "video"/);
  assert.match(page, /<audio controls/);
  assert.match(page, /<video controls/);
  assert.match(css, /comm-attachment-preview-body audio/);
  assert.match(css, /comm-attachment-preview-body video/);
});


test("mail regex escape helper stays syntactically intact", () => {
  assert.match(page, /function regexEscape\(value\)/);
  assert.match(page, /return String\(value \|\| ""\)\.replace/);
  assert.doesNotMatch(page, /\\function regexEscape/);
});


test("Gmail mailbox refreshes silently without page reload and keeps folder UX Gmail-like", () => {
  assert.match(page, /window\.setInterval\(run, 20_000\)/);
  assert.match(page, /visibilitychange/);
  assert.match(page, /syncMailFolder\(selectedAccountId, folderId, \{ quick: true \}\)/);
  assert.match(page, /defaultSentFolderId/);
  assert.match(page, /folderDisplayName/);
  assert.match(page, /Gelen Kutusu/);
  assert.match(page, /Gönderilmiş Postalar/);
  assert.match(page, /Çöp Kutusu/);
  assert.match(page, /Kategoriler/);
  assert.match(page, /Etiketler/);
  assert.match(css, /comm-folder-group/);
  assert.match(css, /comm-folder-subheading/);
});


test("trash and spam are visually excluded from unread badges and unsafe delete controls", () => {
  assert.match(page, /selectedFolderIsTrash/);
  assert.match(page, /selectedFolderIsJunk/);
  assert.match(page, /selectedFolderCountsUnread/);
  assert.match(page, /!selectedFolderIsTrash && !selectedFolderIsJunk/);
  assert.match(page, /\["TRASH","JUNK"\]\.includes\(folderType\(folder\)\)/);
  assert.match(page, /messageAction\("DELETE"\)/);
});


test("unread UX is inbox-scoped, immediate and visually explicit", () => {
  assert.match(page, /selectedInboxUnreadCount/);
  assert.match(page, /activeUnreadFolderId/);
  assert.match(page, /adjustInboxUnreadCount/);
  assert.match(page, /selectedFolderCountsUnread = \(!selectedFolderId && activeTab === "mail-gelen"\)/);
  assert.match(page, /provider === "UNREAD"\) return "●"/);
  assert.match(page, /comm-unread-metric/);
  assert.match(page, /aria-label=\{`\$\{Number\(row\.is_read/);
  assert.match(css, /comm-message-list>button\.unread::before/);
  assert.match(css, /comm-unread-metric>span>i/);
  assert.match(css, /comm-folder-group>button em:not\(:empty\)/);
});

test("mailbox refresh no longer auto-opens the first message", () => {
  assert.match(page, /setSelectedMessage\(\(current\) => list\.find\(\(row\) => row\.id === current\?\.id\) \|\| null\)/);
});
