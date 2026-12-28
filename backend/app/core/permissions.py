from datetime import datetime, timezone
from enum import Enum
from pydantic import BaseModel, Field


class RiskLevel(str, Enum):
    SAFE = "safe"        # Read-only: search files, read notes
    CONFIRM = "confirm"  # Mutating: create/move/delete files, optimize, run commands


class PermissionRequest(BaseModel):
    request_id: str
    action_name: str
    description: str
    parameters: dict = Field(default_factory=dict)
    risk_level: RiskLevel = RiskLevel.CONFIRM


class ActionAuditEntry(BaseModel):
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    action_name: str
    risk_level: RiskLevel
    approved: bool
    summary: str
