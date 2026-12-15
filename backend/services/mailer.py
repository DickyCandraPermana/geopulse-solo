"""Email transport abstraction and Resend/SMTP mailer for LokaPas radar digests."""

from __future__ import annotations

from email.message import EmailMessage
import logging
import os
import smtplib
from typing import Protocol, runtime_checkable

import httpx

logger = logging.getLogger(__name__)

DEFAULT_EMAIL_FROM = "LokaPas <noreply@lokapas.thearinazs.my.id>"


@runtime_checkable
class Mailer(Protocol):
    """Protocol for sending plain-text transactional and digest emails."""

    def send_email(self, to_email: str, subject: str, body_text: str) -> None: ...


class EmailMailer:
    """Send emails via Resend API, SMTP server, or clean dev log fallback."""

    def __init__(self, from_email: str | None = None) -> None:
        self._from_email = from_email

    def send_email(self, to_email: str, subject: str, body_text: str) -> None:
        from_email = (
            self._from_email or os.getenv("EMAIL_FROM") or DEFAULT_EMAIL_FROM
        ).strip() or DEFAULT_EMAIL_FROM
        resend_api_key = os.getenv("RESEND_API_KEY", "").strip()
        if resend_api_key:
            self._send_via_resend(
                resend_api_key=resend_api_key,
                from_email=from_email,
                to_email=to_email,
                subject=subject,
                body_text=body_text,
            )
            return

        smtp_host = os.getenv("SMTP_HOST", "").strip()
        if smtp_host:
            self._send_via_smtp(
                smtp_host=smtp_host,
                from_email=from_email,
                to_email=to_email,
                subject=subject,
                body_text=body_text,
            )
            return

        logger.info(
            "Email delivery skipped (no RESEND_API_KEY or SMTP_HOST configured): to=%s subject=%s",
            to_email,
            subject,
        )

    @staticmethod
    def _send_via_resend(
        *,
        resend_api_key: str,
        from_email: str,
        to_email: str,
        subject: str,
        body_text: str,
    ) -> None:
        try:
            resp = httpx.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {resend_api_key}"},
                json={
                    "from": from_email,
                    "to": [to_email],
                    "subject": subject,
                    "text": body_text,
                },
                timeout=10.0,
            )
        except httpx.HTTPError as exc:
            raise RuntimeError(f"Resend transport error: {exc}") from exc

        if resp.status_code >= 400:
            raise RuntimeError(f"Resend API rejected email delivery (status={resp.status_code}).")

    @staticmethod
    def _send_via_smtp(
        *,
        smtp_host: str,
        from_email: str,
        to_email: str,
        subject: str,
        body_text: str,
    ) -> None:
        raw_port = (os.getenv("SMTP_PORT") or "587").strip() or "587"
        try:
            smtp_port = int(raw_port)
        except ValueError as exc:
            raise RuntimeError(f"Invalid SMTP_PORT configuration: {raw_port!r}") from exc

        smtp_user = os.getenv("SMTP_USER", "").strip()
        smtp_password = os.getenv("SMTP_PASSWORD", "").strip()
        use_starttls = os.getenv("SMTP_STARTTLS", "true").strip().lower() in {"1", "true", "yes"}

        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = from_email
        msg["To"] = to_email
        msg.set_content(body_text)

        try:
            client_cls = smtplib.SMTP_SSL if smtp_port == 465 else smtplib.SMTP
            with client_cls(smtp_host, smtp_port, timeout=10) as client:
                if smtp_port != 465 and use_starttls:
                    client.starttls()
                if smtp_user and smtp_password:
                    client.login(smtp_user, smtp_password)
                client.send_message(msg)
        except (smtplib.SMTPException, OSError) as exc:
            raise RuntimeError(f"SMTP transport error: {exc}") from exc
