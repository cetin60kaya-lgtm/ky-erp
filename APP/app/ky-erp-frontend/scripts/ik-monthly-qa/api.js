// Synthetic data, never reads or writes production. Only the local fixture imports this.
export const qa={uploads:0,downloads:0,folderChecks:0,documents:[],unexpected:[]};
const person={id:"qa-employee",code:"HKN-01",fullName:"QA TEST PERSONEL",department:"QA",title:"Sentetik",status:"AKTIF",activePassive:"AKTIF",startDate:"2020-01-01",hireDate:"2020-01-01",birthDate:"1985-01-01",salary:45500,extraPaymentAmount:2600,roadAllowance:1680,bankAmount:28075,cashAmount:21705,paymentType:"Banka + Elden",bankPaymentType:"Banka + Elden",sgkStatus:"VAR",payrollIncluded:true,annualLeaveEntitlement:20,version:"2026-11-01T00:00:00Z"};
const company=p=>p?.mainCompanyId||"qa-tenant";
export async function getIkAdvancedMonth(p){return {mainCompanyId:company(p),year:p.year,month:p.month,employees:[person],rawEmployees:[person],masterEmployees:[person],adjustments:[],leaves:[],documents:[...qa.documents],rawDocuments:[...qa.documents],contracts:[],payroll:[],sgkRows:[],checks:[],close:{isLocked:false},fileHubPersonnelStorage:{state:"CONFIGURED_UNVERIFIED",providerVerified:false}}}
export async function getIkAdvancedPayroll(p){return {mainCompanyId:company(p),year:p.year,month:p.month,lines:[{employeeId:person.id,status:"CALCULATED",final:{salaryPay:45500,roadPay:1680,premiumAmount:2600,overtimeAmount:0,advanceAmount:0,deductionAmount:0,garnishmentAmount:0,bank:28075,cash:21705,total:49780}}]}}
export async function getIkAdvancedPeriodState(p){return {mainCompanyId:company(p),year:p.year,month:p.month,prepared:true,isLocked:false}}
export async function getIkAdvancedSyncState(p){return {mainCompanyId:company(p),version:"qa-"+qa.uploads}}
export async function getIkAdvancedAuditLogs(){return []}
export async function getIkAdvancedLeaveCenter(){return {policy:{countedWeekdays:[1,2,3,4,5,6],excludeOfficialHolidays:true,maxConcurrentDepartment:1},plans:[],conflicts:[],employees:[{employeeId:person.id,id:person.id,birthDate:person.birthDate,annualRight:20,usedDays:0,balance:20}],cashRequests:[]}}
export async function verifyIkAdvancedDocumentStorage(){qa.folderChecks++;return {state:"FOLDER_VERIFIED",providerVerified:true,writeVerified:false}}
export async function uploadIkAdvancedDocument(file,p){qa.uploads++;const doc={id:"qa-document-"+qa.uploads,employeeId:p.employeeId,fileName:file.name,documentType:p.documentType,date:"2026-11-15",status:"KAYITLI",storageType:"FILE_HUB_PRIVATE",note:p.note};qa.documents.push(doc);return doc}
export async function downloadIkAdvancedDocument(){qa.downloads++;return true}
export async function previewIkAdvancedLeave(){return {countedDays:1,hasCriticalConflict:false,conflicts:[],dayDetails:[]}}
export async function adminMaintainIkAdvancedPerson(){qa.unexpected.push("adminMaintainIkAdvancedPerson");throw Error("Unexpected synthetic write: adminMaintainIkAdvancedPerson")}
export async function deleteIkAdvancedFinanceMovement(){qa.unexpected.push("deleteIkAdvancedFinanceMovement");throw Error("Unexpected synthetic write: deleteIkAdvancedFinanceMovement")}
export async function prepareIkAdvancedPeriod(){qa.unexpected.push("prepareIkAdvancedPeriod");throw Error("Unexpected synthetic write: prepareIkAdvancedPeriod")}
export async function runIkAdvancedCloseCheck(){qa.unexpected.push("runIkAdvancedCloseCheck");throw Error("Unexpected synthetic write: runIkAdvancedCloseCheck")}
export async function saveIkAdvancedException(){qa.unexpected.push("saveIkAdvancedException");throw Error("Unexpected synthetic write: saveIkAdvancedException")}
export async function saveIkAdvancedLeave(){qa.unexpected.push("saveIkAdvancedLeave");throw Error("Unexpected synthetic write: saveIkAdvancedLeave")}
export async function saveIkAdvancedLeavePolicy(){qa.unexpected.push("saveIkAdvancedLeavePolicy");throw Error("Unexpected synthetic write: saveIkAdvancedLeavePolicy")}
export async function saveIkAdvancedLeaveProfile(){qa.unexpected.push("saveIkAdvancedLeaveProfile");throw Error("Unexpected synthetic write: saveIkAdvancedLeaveProfile")}
export async function saveIkAdvancedLeaveCashRequest(){qa.unexpected.push("saveIkAdvancedLeaveCashRequest");throw Error("Unexpected synthetic write: saveIkAdvancedLeaveCashRequest")}
export async function cancelIkAdvancedLeave(){qa.unexpected.push("cancelIkAdvancedLeave");throw Error("Unexpected synthetic write: cancelIkAdvancedLeave")}
export async function saveIkAdvancedFinanceMovement(){qa.unexpected.push("saveIkAdvancedFinanceMovement");throw Error("Unexpected synthetic write: saveIkAdvancedFinanceMovement")}
export async function saveIkAdvancedFinalPayrollControl(){qa.unexpected.push("saveIkAdvancedFinalPayrollControl");throw Error("Unexpected synthetic write: saveIkAdvancedFinalPayrollControl")}
export async function saveIkAdvancedPersonCard(){qa.unexpected.push("saveIkAdvancedPersonCard");throw Error("Unexpected synthetic write: saveIkAdvancedPersonCard")}
export async function saveIkAdvancedBulkCompensation(){qa.unexpected.push("saveIkAdvancedBulkCompensation");throw Error("Unexpected synthetic write: saveIkAdvancedBulkCompensation")}
export async function previewIkAdvancedSgk(){qa.unexpected.push("previewIkAdvancedSgk");throw Error("Unexpected synthetic write: previewIkAdvancedSgk")}
export async function confirmIkAdvancedSgk(){qa.unexpected.push("confirmIkAdvancedSgk");throw Error("Unexpected synthetic write: confirmIkAdvancedSgk")}
export async function updateIkAdvancedFinanceMovement(){qa.unexpected.push("updateIkAdvancedFinanceMovement");throw Error("Unexpected synthetic write: updateIkAdvancedFinanceMovement")}

export async function createIkAdvancedPerson(){qa.unexpected.push("createIkAdvancedPerson");throw Error("Unexpected synthetic write: createIkAdvancedPerson")}
