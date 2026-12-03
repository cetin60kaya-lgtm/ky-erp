using System.Data;
using System.Globalization;
using System.Net;
using System.Text;
using System.Diagnostics;

namespace QuickDataTool;

public sealed partial class MainForm
{
    private bool monthlyExportBusy;

    private async void ExportMonthlyReview()
    {
        if (monthlyExportBusy) return;
        var database = db;
        var card = SelectedCard(ioPerson);
        var month = ioMonthNo.SelectedIndex;
        if (database is null || card is null || month < 1)
        {
            MessageBox.Show(this, "Bağlantıyı kurun ve tek personel / ay seçin.", "Aylık inceleme");
            return;
        }
        var start = new DateTime((int)ioYear.Value, month, 1);
        var end = start.AddMonths(1);
        var path = tnfPath.Text.Trim();
        if (!File.Exists(path) || !string.Equals(Path.GetFileName(path), $"TR{start.Year}.Tnf", StringComparison.OrdinalIgnoreCase))
        {
            MessageBox.Show(this, $"Doğru yıla ait orijinal TR{start.Year}.Tnf dosyasını seçin. Dosya otomatik değiştirilmez.", "Aylık inceleme");
            return;
        }
        monthlyExportBusy = true;
        try
        {
            var snapshot = await Task.Run(() => SyncEngine.ReadAsync(database, new AuditRequest(path, start, end, card, new TnfFormat(), true), CancellationToken.None));
            if (IsDisposed || !ReferenceEquals(database, db) || card != SelectedCard(ioPerson)
                || start.Year != (int)ioYear.Value || month != ioMonthNo.SelectedIndex
                || !string.Equals(path, tnfPath.Text.Trim(), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Kaynak veya dönem değişti. Yeniden listeleyin.");
            if (!snapshot.People.TryGetValue(card, out var person) || person.Ambiguous)
                throw new InvalidOperationException("Tekil personel kimliği doğrulanamadı.");
            int differences = snapshot.Table.AsEnumerable().Count(row => row.Field<string>("İşlem") != "YOK");
            bool matched = differences == 0 && snapshot.Db.Any(m => !string.Equals(m.Tur, "E", StringComparison.OrdinalIgnoreCase));
            using var save = new SaveFileDialog {
                Title = matched ? "Personel beyan formunu kaydet" : "Mutabakat kontrol listesini kaydet",
                Filter = "Yazdırılabilir HTML (*.html)|*.html",
                FileName = $"{(matched ? "BEYAN" : "KONTROL")}_{start:yyyy_MM}_{card}.html",
                OverwritePrompt = true
            };
            if (save.ShowDialog(this) != DialogResult.OK) return;
            var html = MonthlyReviewHtml(snapshot, person.Name, card, matched, differences);
            File.WriteAllText(save.FileName, html, new UTF8Encoding(true));
            MessageBox.Show(this, "Yerel inceleme belgesi kaydedildi. GDB ve TNF değişmedi. Belge kesinleşmiş puantaj veya fiziksel okutma kanıtı değildir.", "Aylık inceleme");
            try { Process.Start(new ProcessStartInfo(save.FileName) { UseShellExecute = true }); }
            catch { /* Saved file can be opened manually. */ }
        }
        catch (Exception ex) { if (!IsDisposed) MessageBox.Show(this, ex.Message, "Aylık inceleme", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        finally { monthlyExportBusy = false; }
    }

    private static string MonthlyReviewHtml(AuditSnapshot s, string name, string card, bool matched, int differences)
    {
        static string H(string? value) => WebUtility.HtmlEncode(value ?? "");
        static string Mark(DbMovement m) => H(m.Time) + (string.Equals(m.Tur, "E", StringComparison.OrdinalIgnoreCase) ? " <b>(E: manuel)</b>" : " (DB normal)");
        var tr = CultureInfo.GetCultureInfo("tr-TR");
        var html = new StringBuilder("<!doctype html><html lang='tr'><head><meta charset='utf-8'><title>Aylık inceleme</title><style>@page{size:A4;margin:12mm}body{font:11px Arial,sans-serif;color:#222;max-width:880px;margin:20px auto}h1{font-size:18px}table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{border:1px solid #999;padding:4px 5px;vertical-align:top;overflow-wrap:anywhere}th{background:#eee;text-align:left}tr{break-inside:avoid}p{line-height:1.35}.muted{color:#555}.blank{min-height:18px}.sig{margin-top:22px;display:flex;justify-content:space-between;gap:20px}</style></head><body>");
        html.Append("<h1>").Append(matched ? "AYLIK PERSONEL İNCELEME / BEYAN FORMU" : "DB–TNF MUTABAKAT KONTROL LİSTESİ").Append("</h1>");
        html.Append("<p><b>Personel:</b> ").Append(H(name)).Append(" &nbsp; <b>Kart:</b> ").Append(H(card))
            .Append(" &nbsp; <b>Dönem:</b> ").Append(H(s.Request.Start.ToString("MMMM yyyy",tr))).Append("</p>");
        html.Append("<p><b>Mutabakat:</b> ").Append(differences).Append(" fark/inceleme satırı. ")
            .Append(matched ? "Okunan normal DB kayıtları TNF ile eşleşiyor. Bu eşleşme kişinin çalıştığı süreyi tek başına kanıtlamaz." : "Kesin imza aşaması kapalı. Farklar veya kaynak eksikliği doğrulanmalı.")
            .Append("</p><p class='muted'>E = geçmişte DB'ye manuel olarak kaydedilmiş hareket; doğruluğu ayrıca teyit edilir. Boş gün/boş taraf devamsızlık anlamına gelmez. Gerçek saat ve neden yalnız personelin beyanı veya doğrulanmış kaynakla tamamlanır. Bu belge hiçbir kaynak kaydını değiştirmez.</p>");
        html.Append("<table><thead><tr><th style='width:17%'>Tarih</th><th style='width:24%'>DB giriş</th><th style='width:24%'>DB çıkış</th><th>Gerçek beyan / açıklama</th></tr></thead><tbody>");
        for (var day = s.Request.Start.Date; day < s.Request.End.Date; day = day.AddDays(1))
        {
            var moves = s.Db.Where(m => m.Date.Date == day && m.Card == card).ToArray();
            string Side(string side) { var list = moves.Where(m => m.Side == side).OrderBy(m => m.Time).Select(Mark).ToArray(); return list.Length == 0 ? "Kayıt yok — teyit gerekli" : string.Join("<br>", list); }
            html.Append("<tr><td>").Append(H(day.ToString("dd.MM ddd", tr))).Append("</td><td>").Append(Side("Giriş")).Append("</td><td>").Append(Side("Çıkış")).Append("</td><td class='blank'>&nbsp;</td></tr>");
        }
        html.Append("</tbody></table>");
        if (matched)
            html.Append("<p>Personel yalnız bizzat doğruladığı saatleri ve açıklamalarını beyan eder. Eksik veya anlaşmazlık varsa açıklama alanında belirtir.</p><div class='sig'><span>Personel tarih / imza: __________________</span><span>Kontrol eden tarih / imza: __________________</span></div>");
        else
            html.Append("<p><b>İMZA / KESİNLEŞTİRME YOK.</b> Önce orijinal kaynaklar karşılaştırılmalıdır.</p>");
        html.Append("<p class='muted'>HKN Hedef REV27 · ").Append(H(DateTime.Now.ToString("dd.MM.yyyy HH:mm", tr))).Append(" · Yerel inceleme belgesi, bordro değildir.</p></body></html>");
        return html.ToString();
    }
    internal static void RunMonthlyReviewSelfTest()
    {
        var day = new DateTime(2026, 11, 2);
        var request = new AuditRequest("synthetic", new DateTime(2026, 11, 1), new DateTime(2026, 12, 1), "00001", new TnfFormat(), true);
        var person = new EmploymentRule("00001", "TEST <person>", day.AddYears(-1), null, true);
        var people = new Dictionary<string, EmploymentRule> { ["00001"] = person };
        var moves = new List<DbMovement> { new(1, "00001", day, "Giriş", "08:30", ""), new(1, "00001", day, "Çıkış", "19:00", "E") };
        var line = request.Format.Build("00001", day, "08:30");
        if (line != "00001,08:30,021126,1,001" || !request.Format.TryParse(line, 0, out var parsed)) throw new InvalidOperationException("FORMAT");
        var terminal = new List<TnfMovement> { parsed };
        var table = SyncEngine.CompareExact(moves, terminal, people, CancellationToken.None);
        if (table.AsEnumerable().Any(x => x.Field<string>("İşlem") != "YOK")) throw new InvalidOperationException("MATCH");
        var snap = new AuditSnapshot(request, table, moves, people, [line], Encoding.UTF8, "", "", 0, 0, 0);
        var output = MonthlyReviewHtml(snap, person.Name, person.Card, true, 0);
        if (!output.Contains("TEST &lt;person&gt;") || !output.Contains("E: manuel") || !output.Contains("Kayıt yok") || !output.Contains("Personel tarih / imza"))
            throw new InvalidOperationException("FORM");
        terminal.Add(parsed with { Index = 1 });
        var mismatch = SyncEngine.CompareExact(moves, terminal, people, CancellationToken.None);
        if (!mismatch.AsEnumerable().Any(x => x.Field<string>("İşlem") == "İNCELE")) throw new InvalidOperationException("DUPLICATE");
        var blocked = MonthlyReviewHtml(snap, person.Name, person.Card, false, 1);
        if (blocked.Contains("Personel tarih / imza") || !blocked.Contains("İMZA / KESİNLEŞTİRME YOK")) throw new InvalidOperationException("SIGN_GATE");
    }

}
