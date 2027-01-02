using System.Globalization;
using CleaningSuite.Application.Finance;
using CleaningSuite.Infrastructure.QualityCycle;
using QuestPDF.Fluent;
using QuestPDF.Infrastructure;

namespace CleaningSuite.Infrastructure.Finance;

/// <summary>A person's key pickups and handovers, under their paid work on both PDFs. No amounts: key handling carries no pay.</summary>
internal static class KeyJobsPdfTable
{
    public static void Add(ColumnDescriptor col, LedgerPerson person, TimeZoneInfo zone)
    {
        if (person.KeyJobs is not { Count: > 0 } jobs) return;
        col.Item().Element(c => ReportPdfTheme.Band(c, "Key handling"));
        col.Item().Table(table =>
        {
            table.ColumnsDefinition(x => { x.RelativeColumn(1.2f); x.RelativeColumn(3.3f); x.RelativeColumn(1.5f); x.RelativeColumn(1.7f); x.RelativeColumn(3); });
            table.Header(h => { foreach (var t in new[] { "Date", "Address", "Time", "Work", "Keys" }) h.Cell().Element(ReportPdfTheme.Head).Text(t); });
            foreach (var job in jobs)
            {
                table.Cell().Element(Cell).Text(job.Date.ToString("ddd d MMM", CultureInfo.GetCultureInfo("en-GB"))).SemiBold();
                table.Cell().Element(Cell).Text(job.BranchName);
                table.Cell().Element(Cell).Text(job.StartUtc is { } start && job.EndUtc is { } end ? $"{Time(start, zone)}–{Time(end, zone)}" : "—");
                table.Cell().Element(Cell).Text(Work(job));
                table.Cell().Element(Cell).Text(KeysText(job));
            }
        });
        col.Item().Text("Key handling is listed for information and carries no pay.").FontSize(7.5f);
    }

    private static string Work(LedgerKeyJob job) => job.Kind == Domain.Partners.PartnerKeyRequest.KindHandover ? "Key handover" : "Key pickup";

    private static string KeysText(LedgerKeyJob job)
    {
        var parts = new List<string>();
        if (job.Keys.Count > 0) parts.Add(string.Join(", ", job.Keys));
        if (job.KeysNotMoved.Count > 0) parts.Add($"{(job.Kind == Domain.Partners.PartnerKeyRequest.KindHandover ? "not given back" : "not received")}: {string.Join(", ", job.KeysNotMoved)}");
        return parts.Count == 0 ? "Not recorded" : string.Join("; ", parts);
    }

    private static string Time(DateTime utc, TimeZoneInfo zone) =>
        TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone).ToString("HH:mm", CultureInfo.InvariantCulture);
    private static IContainer Cell(IContainer c) => c.Border(0.5f).BorderColor(ReportPdfTheme.Line).Padding(5);
}
