import asyncio
import math
import os
import ssl
from datetime import datetime, timezone

from cryptography import x509
import certifi
from cryptography.x509.oid import NameOID
from fastapi import HTTPException

from backend.security.hosts import normalize_domain, match_hostname
from backend.services.dns import resolve_public

async def fetch_leaf(ip: str, domain: str, *, verify: bool):
    context = ssl.create_default_context() if verify else ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    if verify:
        context.load_verify_locations(cafile=os.getenv('SSL_CA_FILE') or certifi.where())
    context.check_hostname = False
    if not verify:
        context.verify_mode = ssl.CERT_NONE
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    writer = None
    try:
        # The validated IP is passed as host: no second DNS query and no redirects.
        _, writer = await asyncio.wait_for(asyncio.open_connection(host=ip, port=443, ssl=context, server_hostname=domain, ssl_handshake_timeout=4), timeout=5)
        der = writer.get_extra_info('ssl_object').getpeercert(binary_form=True)
        if not der or len(der) > 65536:
            raise HTTPException(502, 'apiError')
        return der
    finally:
        if writer:
            writer.close()
            try:
                await asyncio.wait_for(writer.wait_closed(), timeout=.5)
            except (OSError, TimeoutError, ssl.SSLError):
                pass

async def check_certificate(domain: str):
    domain = normalize_domain(domain)
    try:
        async with asyncio.timeout(12):
            addresses = await resolve_public(domain)
            der = None
            trusted = False
            for ip in addresses[:4]:
                try:
                    der = await fetch_leaf(ip, domain, verify=True)
                    trusted = True
                    break
                except ssl.SSLCertVerificationError:
                    der = await fetch_leaf(ip, domain, verify=False)
                    break
                except (OSError, ssl.SSLError):
                    continue
            if not der:
                raise HTTPException(502, 'apiError')
    except TimeoutError:
        raise HTTPException(504, 'timeout') from None
    except (OSError, ssl.SSLError, ValueError):
        raise HTTPException(502, 'apiError') from None
    cert = x509.load_der_x509_certificate(der)
    cn = cert.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    try:
        san = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
        names = san.get_values_for_type(x509.DNSName)
        ip_names = [str(address) for address in san.get_values_for_type(x509.IPAddress)]
        matching_names = names
    except x509.ExtensionNotFound:
        names, ip_names = [], []
        matching_names = [cn[0].value] if cn else []
    hostname_match = match_hostname(domain, matching_names, ip_names)
    now = datetime.now(timezone.utc)
    issued, expires = cert.not_valid_before_utc, cert.not_valid_after_utc
    result = {
        'domain': domain, 'subject': cn[0].value if cn else (names[0] if names else domain),
        'issuer': cert.issuer.rfc4514_string(), 'issued': issued.isoformat(), 'expires': expires.isoformat(),
        'days_remaining': math.floor((expires - now).total_seconds() / 86400),
        'alternative_names': names + ip_names, 'hostname_match': hostname_match, 'chain_trusted': trusted,
        'valid': trusted and hostname_match and issued <= now <= expires,
    }
    return result
