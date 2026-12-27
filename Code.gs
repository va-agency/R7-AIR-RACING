function doPost(e) {
  const d = JSON.parse(e.postData.contents);
  if (!/^[\w.+-]+@[\w.-]+$/.test(d.email) || !/^[A-Z0-9]{6}$/.test(d.room) || /^[=+\-]/.test(d.email)) return;
  SpreadsheetApp.openById('18FIcoDNzc3F-qFFGJEbk4y_zuoSNaYfYqRD5yvU2AaU')
    .getSheets()[0].appendRow([new Date(), d.email, d.room]);
  return ContentService.createTextOutput('ok');
}
