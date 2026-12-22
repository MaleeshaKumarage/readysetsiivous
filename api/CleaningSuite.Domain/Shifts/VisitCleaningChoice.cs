using CleaningSuite.Domain.Common;

namespace CleaningSuite.Domain.Shifts;

/// <summary>
/// The cleaning type of one generated visit of a recurring work order. A generated visit has no record of its own, so
/// its type is kept here, keyed by the visit's generated start. Moving the visit does not change that start, so the
/// choice follows the visit. Extra visits keep their type on their <see cref="ShiftOccurrenceException"/> instead.
/// </summary>
public class VisitCleaningChoice : BaseDocument
{
    public Guid ShiftId { get; set; }
    /// <summary>The visit's generated start, before any move.</summary>
    public DateTime OriginalStartUtc { get; set; }
    /// <summary>"Normal", "Deep" or "SuperDeep".</summary>
    public string CleaningType { get; set; } = "Normal";
    /// <summary>The company's deep or super deep cleaning price, excl. VAT, frozen when the visit became Deep or SuperDeep. Null for a Normal visit.</summary>
    public decimal? DeepSurchargeNet { get; set; }

    /// <summary>One record per generated visit, so setting the type twice updates the same record.</summary>
    public static Guid IdFor(Guid shiftId, DateTime originalStartUtc)
    {
        var bytes = shiftId.ToByteArray();
        var ticks = BitConverter.GetBytes(DateTime.SpecifyKind(originalStartUtc, DateTimeKind.Utc).Ticks);
        for (var i = 0; i < 8; i++) bytes[8 + i] ^= ticks[i];
        return new Guid(bytes);
    }
}
