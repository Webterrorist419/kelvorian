"""Password hashing shared by the installer and the private admin login."""
import base64
import hashlib
import hmac
import secrets

ITERATIONS = 600_000

def hash_password(password: str) -> str:
    if not 12 <= len(password) <= 256:
        raise ValueError('Пароль должен содержать от 12 до 256 символов.')
    salt = secrets.token_bytes(24)
    derived = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, ITERATIONS)
    return 'pbkdf2_sha256$%d$%s$%s' % (ITERATIONS, base64.b64encode(salt).decode(), base64.b64encode(derived).decode())

def verify_password(password: str, encoded: str) -> bool:
    try:
        algorithm, rounds, salt, expected = encoded.split('$')
        rounds = int(rounds)
        if algorithm != 'pbkdf2_sha256' or not ITERATIONS <= rounds <= 2_000_000 or len(password) > 256:
            return False
        salt_bytes = base64.b64decode(salt, validate=True)
        expected_bytes = base64.b64decode(expected, validate=True)
        if len(salt_bytes) < 16 or len(expected_bytes) != 32: return False
        actual = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt_bytes, rounds)
        return hmac.compare_digest(actual, expected_bytes)
    except (ValueError, TypeError):
        return False
