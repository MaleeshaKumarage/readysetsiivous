using System.Security.Cryptography;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Services;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Bookings;
using CleaningSuite.Domain.Common;
using CleaningSuite.Domain.Services;
using FluentValidation;
using JasperFx;
using MediatR;
using Npgsql;

namespace CleaningSuite.Application.Bookings.Commands;

// ---- public booking ----

public record CreatePublicBookingCommand(
    string LocalDate,
    string StartTime,
    Guid ServiceId,
    string CustomerName,
    string CustomerPhone,
    string CustomerEmail,
    string Street,
    string PostalCode,
    string City,
    string? Notes,
    decimal? ExpectedPriceGross = null,
    string? IdempotencyKey = null) : IRequest<PublicBookingResult>
{
    public override string ToString() => nameof(CreatePublicBookingCommand);
}

public record PublicBookingResult(
    Guid BookingId,
    string BookingNumber,
    string CustomerReference,
    string ManagementKey,
    decimal PriceGross = 0,
    string Currency = "EUR")
{
    public override string ToString() => nameof(PublicBookingResult);
}

public class CreatePublicBookingValidator : AbstractValidator<CreatePublicBookingCommand>
{
    public CreatePublicBookingValidator()
    {
        RuleFor(x => x.LocalDate).Matches(@"^\d{4}-\d{2}-\d{2}$");
        RuleFor(x => x.StartTime).Matches(@"^\d{2}:\d{2}$");
        RuleFor(x => x.CustomerName).NotEmpty().MaximumLength(150);
        RuleFor(x => x.CustomerPhone).NotEmpty().MaximumLength(40);
        RuleFor(x => x.CustomerEmail).EmailAddress().When(x => !string.IsNullOrEmpty(x.CustomerEmail));
        RuleFor(x => x.Street).NotEmpty().MaximumLength(200);
        RuleFor(x => x.City).NotEmpty().MaximumLength(100);
        RuleFor(x => x.CustomerEmail).MaximumLength(254);
        RuleFor(x => x.PostalCode).MaximumLength(20);
        RuleFor(x => x.Notes).MaximumLength(2000);
        RuleFor(x => x.IdempotencyKey).Matches("^[A-F0-9]{64}$").When(x => x.IdempotencyKey is not null);
    }
}

public class CreatePublicBookingHandler : IRequestHandler<CreatePublicBookingCommand, PublicBookingResult>
{
    private readonly ITenantContext _context;
    private readonly IServiceRepository _services;
    private readonly IBookingRepository _bookings;
    private readonly AvailabilityEngine _availability;
    private readonly CleaningSuite.Application.Notifications.IStaffAlerts? _alerts;

    public CreatePublicBookingHandler(
        ITenantContext context,
        IServiceRepository services,
        IBookingRepository bookings,
        AvailabilityEngine availability,
        CleaningSuite.Application.Notifications.IStaffAlerts? alerts = null)
    {
        _context = context;
        _services = services;
        _bookings = bookings;
        _availability = availability;
        _alerts = alerts;
    }

    public async Task<PublicBookingResult> Handle(CreatePublicBookingCommand request, CancellationToken ct)
    {
        // The random request key is a recovery credential. Persist only its derived identity and payload digest.
        var key = request.IdempotencyKey;
        if (key is not null && (key.Length != 64 || key.Any(c => c is not (>= '0' and <= '9' or >= 'A' and <= 'F'))))
            throw new ValidationException("Use a valid booking recovery key.");
        var bookingId = key is null ? Guid.NewGuid() : new Guid(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes($"booking:{_context.TenantId}:{key}")).AsSpan(0, 16));
        var fingerprint = BookingManagementKey.Hash(System.Text.Json.JsonSerializer.Serialize(request with { IdempotencyKey = null }));
        var recoveryKey = key is null ? null : BookingManagementKey.Hash($"booking-management:{_context.TenantId}:{key}");
        // All reads and writes share a serializable transaction. A retry must
        // discard tracked documents and recheck availability against committed bookings.
        for (var attempt = 0; attempt < 3; attempt++)
        {
            try
            {
                await _bookings.BeginReservationAsync(ct);
                if (key is not null && await _bookings.GetByIdAsync(bookingId, ct) is { } existing)
                {
                    if (existing.RequestFingerprint != fingerprint)
                        throw new SlotConflictException("This recovery key belongs to a different booking request. Recover the original booking before making another.");
                    return new PublicBookingResult(existing.Id, existing.BookingNumber, existing.CustomerReference!, recoveryKey!, existing.Total.Gross, existing.Service.Currency);
                }
                var service = await _services.GetByIdAsync(request.ServiceId, ct)
                    ?? throw new NotFoundException("Service", request.ServiceId);
                if (request.ExpectedPriceGross is { } expected && expected != Money.FromNet(service.PriceNet, service.VatRatePercent).Gross)
                    throw new SlotConflictException("Service price changed. Review the current service price before submitting again.");
                var (startUtc, endUtc) = await _availability.ReserveAsync(
                    _context.TenantId, request.LocalDate, request.StartTime, service, ct: ct);
                var number = await _bookings.NextCounterAsync($"booking-{startUtc.Year}", ct);

                var managementKey = recoveryKey ?? BookingManagementKey.Generate();
                var booking = new Booking
                {
                    Id = bookingId,
                    RequestFingerprint = recoveryKey is null ? null : fingerprint,
                    BookingNumber = $"RSS-{startUtc.Year}-{number:D6}",
                    Customer = new Customer
                    {
                        Name = request.CustomerName,
                        Phone = request.CustomerPhone,
                        Email = request.CustomerEmail,
                    },
                    CleaningAddress = new Address
                    {
                        Street = request.Street,
                        PostalCode = request.PostalCode,
                        City = request.City,
                    },
                    ServiceId = service.Id.ToString(),
                    Service = new ServiceSnapshot
                    {
                        NameFi = service.Name.For("fi") ?? "",
                        NameEn = service.Name.For("en") ?? "",
                        NameSv = service.Name.For("sv") ?? "",
                        DurationMinutes = service.DurationMinutes,
                        PriceNet = service.PriceNet,
                        VatRatePercent = service.VatRatePercent,
                        Currency = service.Currency,
                    },
                    StartUtc = startUtc,
                    EndUtc = endUtc,
                    StartLocalDate = request.LocalDate,
                    StartLocalTime = request.StartTime,
                    Total = Money.FromNet(service.PriceNet, service.VatRatePercent),
                    Status = Booking.StatusNew,
                    Source = "Public",
                    CustomerReference = GenerateReference(),
                    ManagementKeyHash = BookingManagementKey.Hash(managementKey),
                    Notes = request.Notes,
                    History = [new StatusEvent { Status = Booking.StatusNew, By = "customer" }],
                };

                await _bookings.SaveAsync(booking, ct);
                // Only a new booking is announced; a recovered retry returned earlier.
                if (_alerts is not null)
                    await _alerts.SendAsync(CleaningSuite.Application.Notifications.OfficeAlerts.BookingNew, booking.Id.ToString("N"),
                        CleaningSuite.Application.Notifications.OfficeAlerts.BookingText(booking.BookingNumber, booking.Service.NameEn is { Length: > 0 } en ? en : booking.Service.NameFi,
                            booking.StartLocalDate, booking.StartLocalTime, booking.Customer.Name), ct);
                return new PublicBookingResult(booking.Id, booking.BookingNumber, booking.CustomerReference!, managementKey, booking.Total.Gross, service.Currency);
            }
            catch (Exception ex) when (IsReservationConflict(ex) || (key is not null && IsDuplicateBooking(ex)))
            {
                // A concurrent retry with the same key committed first. The next attempt re-reads that booking and returns it.
                if (attempt == 2)
                    throw new SlotConflictException("Booking changed concurrently, please try again");
            }
        }

        throw new SlotConflictException("Could not allocate booking number, try again");
    }

    private static bool IsDuplicateBooking(Exception exception) =>
        exception is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation }
        || (exception.InnerException is { } inner && IsDuplicateBooking(inner));

    private static bool IsReservationConflict(Exception exception) =>
        exception is ConcurrencyException
        || exception is PostgresException { SqlState: PostgresErrorCodes.SerializationFailure }
        || (exception.InnerException is { } inner && IsReservationConflict(inner));

    private static string GenerateReference()
    {
        const string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        return string.Create(6, RandomNumberGenerator.GetInt32(int.MaxValue), (chars, seed) =>
        {
            for (var i = 0; i < chars.Length; i++)
                chars[i] = alphabet[(seed >> (i * 5)) % alphabet.Length];
        });
    }
}

// ---- public cancel ----

public record CancelPublicBookingCommand(string BookingNumber, string? ManagementKey) : IRequest<Unit>
{
    public override string ToString() => nameof(CancelPublicBookingCommand);
}

public class CancelPublicBookingHandler : IRequestHandler<CancelPublicBookingCommand, Unit>
{
    private readonly IBookingRepository _bookings;
    private readonly CleaningSuite.Application.Notifications.IStaffAlerts? _alerts;

    public CancelPublicBookingHandler(IBookingRepository bookings, CleaningSuite.Application.Notifications.IStaffAlerts? alerts = null)
    { _bookings = bookings; _alerts = alerts; }

    public async Task<Unit> Handle(CancelPublicBookingCommand request, CancellationToken ct)
    {
        var booking = await _bookings.GetByNumberAsync(request.BookingNumber, ct);
        if (booking is null || !BookingManagementKey.Verify(request.ManagementKey, booking.ManagementKeyHash))
            throw new CleaningSuite.Application.Common.PublicBookingNotFoundException();

        if (booking.Status is Booking.StatusCancelled or Booking.StatusCompleted)
            throw new SlotConflictException("Booking can no longer be cancelled");

        booking.Status = Booking.StatusCancelled;
        booking.UpdatedUtc = DateTime.UtcNow;
        booking.History.Add(new StatusEvent { Status = Booking.StatusCancelled, By = "customer" });

        await _bookings.SaveAsync(booking, ct);
        if (_alerts is not null)
            await _alerts.SendAsync(CleaningSuite.Application.Notifications.OfficeAlerts.BookingCancelled, booking.Id.ToString("N"),
                CleaningSuite.Application.Notifications.OfficeAlerts.BookingText(booking.BookingNumber, booking.Service.NameEn is { Length: > 0 } en ? en : booking.Service.NameFi,
                    booking.StartLocalDate, booking.StartLocalTime, booking.Customer.Name), ct);
        return Unit.Value;
    }
}

// ---- admin actions ----

public record ConfirmBookingCommand(Guid Id, string? Note) : IRequest<Unit>;
public record CancelBookingCommand(Guid Id, string? Note) : IRequest<Unit>;
public record CompleteBookingCommand(Guid Id, string? Note) : IRequest<Unit>;

public abstract class StatusChangeHandler<T> : IRequestHandler<T, Unit> where T : class, IRequest<Unit>
{
    private readonly IBookingRepository _bookings;
    private readonly string _targetStatus;
    private readonly string _actor;

    protected StatusChangeHandler(IBookingRepository bookings, string targetStatus, string actor)
    {
        _bookings = bookings;
        _targetStatus = targetStatus;
        _actor = actor;
    }

    protected abstract Guid GetId(T request);
    protected abstract string? GetNote(T request);

    public async Task<Unit> Handle(T request, CancellationToken ct)
    {
        var booking = await _bookings.GetByIdAsync(GetId(request), ct)
            ?? throw new NotFoundException("Booking", GetId(request));

        if (booking.Status == Booking.StatusCancelled)
            throw new SlotConflictException("Booking is cancelled");

        booking.Status = _targetStatus;
        booking.UpdatedUtc = DateTime.UtcNow;
        booking.History.Add(new StatusEvent { Status = _targetStatus, By = _actor, Note = GetNote(request) });

        await _bookings.SaveAsync(booking, ct);
        return Unit.Value;
    }
}

public class ConfirmBookingHandler : StatusChangeHandler<ConfirmBookingCommand>
{
    public ConfirmBookingHandler(IBookingRepository bookings)
        : base(bookings, Booking.StatusConfirmed, "admin") { }

    protected override Guid GetId(ConfirmBookingCommand request) => request.Id;
    protected override string? GetNote(ConfirmBookingCommand request) => request.Note;
}

public class CancelBookingHandler : StatusChangeHandler<CancelBookingCommand>
{
    public CancelBookingHandler(IBookingRepository bookings)
        : base(bookings, Booking.StatusCancelled, "admin") { }

    protected override Guid GetId(CancelBookingCommand request) => request.Id;
    protected override string? GetNote(CancelBookingCommand request) => request.Note;
}

public class CompleteBookingHandler : StatusChangeHandler<CompleteBookingCommand>
{
    public CompleteBookingHandler(IBookingRepository bookings)
        : base(bookings, Booking.StatusCompleted, "admin") { }

    protected override Guid GetId(CompleteBookingCommand request) => request.Id;
    protected override string? GetNote(CompleteBookingCommand request) => request.Note;
}
