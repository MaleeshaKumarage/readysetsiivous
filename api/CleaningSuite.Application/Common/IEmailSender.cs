namespace CleaningSuite.Application.Common;

/// <summary>A file sent with an email.</summary>
public sealed record EmailAttachment(string FileName, byte[] Content);

/// <summary>Sends transactional email (invites, notifications).</summary>
public interface IEmailSender
{
    Task SendAsync(string to, string subject, string html, CancellationToken ct = default);

    /// <summary>Sends an email with files attached. Throws when the email could not be sent.</summary>
    Task SendAsync(string to, string subject, string html, IReadOnlyList<EmailAttachment> attachments, CancellationToken ct = default);
}
