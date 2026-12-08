import ipaddress
from collections.abc import Iterable

def parse_networks(value: str) -> tuple:
    return tuple(ipaddress.ip_network(part.strip(), strict=False) for part in value.split(',') if part.strip())

def client_ip(peer: str, forwarded: str | None, trusted: Iterable) -> str:
    try:
        current = ipaddress.ip_address(peer)
    except ValueError:
        return peer
    def is_trusted(address):
        return any(address.version == net.version and address in net for net in trusted)
    if not forwarded or not is_trusted(current):
        return str(current)
    parts = forwarded.split(',')
    if len(parts) > 16:
        return str(current)
    try:
        chain = [ipaddress.ip_address(part.strip()) for part in parts]
    except ValueError:
        return str(current)
    for address in reversed(chain):
        if not is_trusted(current):
            break
        current = address
    return str(current)
