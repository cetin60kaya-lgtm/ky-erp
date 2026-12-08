// Synthetic data, never reads or writes production. Only the local fixture imports this.
export const qa={uploads:0,downloads:0,folderChecks:0,documents:[],unexpected:[],cardWrites:0,movementWrites:0,movementDeletes:0,movements:[],locked:false,paid:false,version:0,logs:[],movementUpdates:0,prints:[],excels:[],plans:[],leaveWrites:0,leaveCancels:0,leavePreviews:0,previewConflict:false,closeChecks:0,storageState:"FOLDER_VERIFIED"};
const person={id:"qa-employee",code:"HKN-01",fullName:"QA TEST PERSONEL",department:"QA",title:"Sentetik",status:"AKTIF",activePassive:"AKTIF",startDate:"2020-01-01",hireDate:"2020-01-01",birthDate:"1985-01-01",salary:45500,extraPaymentAmount:2600,roadAllowance:1680,bankAmount:28075,cashAmount:21705,paymentType:"Banka + Elden",bankPaymentType:"Banka + Elden",sgkStatus:"VAR",sgkFollow:true,payrollIncluded:true,annualLeaveEntitlement:20,version:"2026-11-01T00:00:00Z"};
const departed={...person,id:"qa-departed",code:"HKN-99",fullName:"QA PASIF PERSONEL",status:"PASIF",activePassive:"PASIF",exitDate:"2026-11-15"};
const company=p=>p?.mainCompanyId||"qa-tenant";
export async function getIkAdvancedMonth(p){return {mainCompanyId:company(p),year:p.year,month:p.month,employees:[{...person}],rawEmployees:[{...person}],masterEmployees:[{...person},{...departed}],adjustments:qa.movements.map(row=>({...row})),leaves:[],documents:[...qa.documents],rawDocuments:[...qa.documents],contracts:[],payroll:[],sgkRows:[],checks:[],close:{isLocked:qa.locked},fileHubPersonnelStorage:{state:"CONFIGURED_UNVERIFIED",providerVerified:false}}}
export async function getIkAdvancedPayroll(p){return {mainCompanyId:company(p),year:p.year,month:p.month,lines:[{employeeId:person.id,status:qa.paid?"PAID":"CALCULATED",frozen:qa.paid||qa.locked,final:{salaryPay:45500,roadPay:1680,premiumAmount:2600,overtimeAmount:0,advanceAmount:0,deductionAmount:0,garnishmentAmount:0,bank:28075,cash:21705,total:49780}}]}}
export async function getIkAdvancedPeriodState(p){return {mainCompanyId:company(p),year:p.year,month:p.month,prepared:true,isLocked:qa.locked}}
export async function getIkAdvancedSyncState(p){return {mainCompanyId:company(p),version:"qa-"+qa.uploads+"-"+qa.version}}
export async function getIkAdvancedAuditLogs(){return qa.logs.map(row=>({...row}))}
export async function getIkAdvancedLeaveCenter(){return {policy:{countedWeekdays:[1,2,3,4,5,6],excludeOfficialHolidays:true,maxConcurrentDepartment:1},plans:qa.plans.map(row=>({...row})),conflicts:[],employees:[{employeeId:person.id,id:person.id,birthDate:person.birthDate,annualRight:20,usedDays:0,balance:20}],cashRequests:[]}}
export async function verifyIkAdvancedDocumentStorage(){qa.folderChecks++;return {state:qa.storageState,providerVerified:qa.storageState==="FOLDER_VERIFIED",writeVerified:false}}
export async function uploadIkAdvancedDocument(file,p){qa.uploads++;const doc={id:"qa-document-"+qa.uploads,employeeId:p.employeeId,fileName:file.name,documentType:p.documentType,date:"2026-11-15",status:"KAYITLI",storageType:"FILE_HUB_PRIVATE",note:p.note};qa.documents.push(doc);return doc}
export async function downloadIkAdvancedDocument(){qa.downloads++;return true}
export async function previewIkAdvancedLeave(p){qa.leavePreviews++;if(p.mainCompanyId!=="qa-tenant"||p.employeeId!==person.id)throw Error("Wrong leave scope");return {countedDays:1,calendarDays:1,balanceAfter:19,annualCoveredDays:1,annualExcessDays:0,hasCriticalConflict:qa.previewConflict,conflicts:[],dayDetails:[]}}
export async function adminMaintainIkAdvancedPerson(){qa.unexpected.push("adminMaintainIkAdvancedPerson");throw Error("Unexpected synthetic write: adminMaintainIkAdvancedPerson")}
export async function deleteIkAdvancedFinanceMovement(p){
 if(qa.locked||p.mainCompanyId!=="qa-tenant"||!qa.movements.some(row=>row.id===p.id))throw Error("Unexpected movement delete");
 qa.movementDeletes++;qa.version++;qa.movements=qa.movements.filter(row=>row.id!==p.id);return {deleted:true};
}
export async function prepareIkAdvancedPeriod(){qa.unexpected.push("prepareIkAdvancedPeriod");throw Error("Unexpected synthetic write: prepareIkAdvancedPeriod")}
export async function runIkAdvancedCloseCheck(p){if(p.mainCompanyId!=="qa-tenant"||p.year!==2026||p.month!==11||p.lock&&p.unlock)throw Error("Wrong close scope");qa.closeChecks++;if(p.lock)qa.locked=true;if(p.unlock)qa.locked=false;qa.version++;return {year:p.year,month:p.month,isLocked:qa.locked,checks:[{title:"QA kontrol",ok:true}]}}
export async function saveIkAdvancedException(){qa.unexpected.push("saveIkAdvancedException");throw Error("Unexpected synthetic write: saveIkAdvancedException")}
export async function saveIkAdvancedLeave(p){if(qa.locked||qa.previewConflict||p.mainCompanyId!=="qa-tenant"||p.employeeId!==person.id||p.startDate!=="2026-11-17"||p.returnDate!=="2026-11-18")throw Error("Invalid synthetic leave write");qa.leaveWrites++;qa.version++;const plan={...p,id:"qa-plan-"+qa.leaveWrites,fullName:person.fullName,department:person.department,endDate:p.startDate,countedDays:1};qa.plans.push(plan);return {planId:plan.id,status:plan.status}}
export async function saveIkAdvancedLeavePolicy(){qa.unexpected.push("saveIkAdvancedLeavePolicy");throw Error("Unexpected synthetic write: saveIkAdvancedLeavePolicy")}
export async function saveIkAdvancedLeaveProfile(){qa.unexpected.push("saveIkAdvancedLeaveProfile");throw Error("Unexpected synthetic write: saveIkAdvancedLeaveProfile")}
export async function saveIkAdvancedLeaveCashRequest(){qa.unexpected.push("saveIkAdvancedLeaveCashRequest");throw Error("Unexpected synthetic write: saveIkAdvancedLeaveCashRequest")}
export async function cancelIkAdvancedLeave(p){const plan=qa.plans.find(x=>x.id===p.id);if(qa.locked||!plan||p.mainCompanyId!=="qa-tenant"||!p.reason)throw Error("Invalid synthetic leave cancel");plan.status="CANCELLED";qa.leaveCancels++;qa.version++;return {id:p.id,cancelled:true}}
export async function saveIkAdvancedFinanceMovement(p){
 if(qa.locked||p.mainCompanyId!=="qa-tenant"||p.employeeId!==person.id||p.adjustmentType!=="Avans"||Number(p.amount)!==125)throw Error("Unexpected finance write");
 if(qa.movements.some(row=>row.clientMutationId===p.clientMutationId))throw Error("Duplicate fixture write");
 qa.movementWrites++;qa.version++;const row={...p,id:"qa-movement-"+qa.movementWrites,type:p.adjustmentType};qa.movements.push(row);qa.logs.push({id:"qa-audit-create",mainCompanyId:"qa-tenant",period:p.date.slice(0,7),employeeId:p.employeeId,entityType:"HAREKET",action:"FINANCE_CREATE",summary:"Avans kaydı eklendi.",details:{movementIds:[row.id]},createdAt:"2026-11-15"});return row;
}
export async function saveIkAdvancedFinalPayrollControl(){qa.unexpected.push("saveIkAdvancedFinalPayrollControl");throw Error("Unexpected synthetic write: saveIkAdvancedFinalPayrollControl")}
export async function saveIkAdvancedPersonCard(id,p){
 if(id!==person.id||p.mainCompanyId!=="qa-tenant"||p.expectedVersion!==person.version)throw Error("Unexpected card scope/version");
 qa.cardWrites++;qa.version++;person.note=p.note;person.version="2026-11-02T00:00:0"+qa.cardWrites+"Z";
 return {saved:true,employeeId:id,mainCompanyId:p.mainCompanyId,version:person.version,masterCard:{...person}};
}
export async function saveIkAdvancedBulkCompensation(){qa.unexpected.push("saveIkAdvancedBulkCompensation");throw Error("Unexpected synthetic write: saveIkAdvancedBulkCompensation")}
export async function previewIkAdvancedSgk(){qa.unexpected.push("previewIkAdvancedSgk");throw Error("Unexpected synthetic write: previewIkAdvancedSgk")}
export async function confirmIkAdvancedSgk(){qa.unexpected.push("confirmIkAdvancedSgk");throw Error("Unexpected synthetic write: confirmIkAdvancedSgk")}
export async function updateIkAdvancedFinanceMovement(p){
 const row=qa.movements.find(item=>item.id===p.id);
 if(qa.locked||qa.paid||!row||p.mainCompanyId!=="qa-tenant"||p.employeeId!==row.employeeId||Number(p.amount)!==150)throw Error("Wrong synthetic finance correction target");
 Object.assign(row,p,{type:p.adjustmentType});qa.movementUpdates++;qa.version++;return {...row};
}

export async function createIkAdvancedPerson(){qa.unexpected.push("createIkAdvancedPerson");throw Error("Unexpected synthetic write: createIkAdvancedPerson")}
