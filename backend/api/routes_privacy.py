"""가림 모드 켜기·끄기"""
from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel

from core import privacy_mode
from core.demo_mode import is_demo_pin_configured, verify_demo_pin

privacy_router = APIRouter(prefix="/privacy", tags=["privacy"])


class PrivacyUpdate(BaseModel):
    enabled: bool
    pin: Optional[str] = None


def _status() -> dict:
    return {"enabled": privacy_mode.is_on(), "pin_required": is_demo_pin_configured()}


@privacy_router.get("")
def get_privacy():
    return _status()


@privacy_router.post("")
def set_privacy(body: PrivacyUpdate):
    """켤 때마다 최신 실제 DB로 더미 DB를 새로 만든다. 끌 때는 DEMO_PIN이 설정돼 있으면 확인."""
    if body.enabled:
        privacy_mode.enable()
    else:
        if is_demo_pin_configured():
            verify_demo_pin(body.pin or "")
        privacy_mode.disable()
    return _status()
