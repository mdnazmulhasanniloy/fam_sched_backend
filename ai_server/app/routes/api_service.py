import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from app.security.auth import require_user
from app.services.ai_service import parse_events_from_description

router = APIRouter()
logger = logging.getLogger(__name__)

# Caps cost per request (a long email or school letter fits easily).
MAX_DESCRIPTION_CHARS = 30000


class DescriptionInput(BaseModel):
    description: str = Field(min_length=1, max_length=MAX_DESCRIPTION_CHARS)
    timezone: Optional[str] = Field(default=None, max_length=64)


@router.post("/generate-events")
async def generate_events(body: DescriptionInput, user_id: str = Depends(require_user)):
    try:
        events = await run_in_threadpool(parse_events_from_description, body.description)
    except ValueError:
        raise HTTPException(status_code=422, detail="Unable to extract valid events")
    except RuntimeError:
        raise HTTPException(status_code=503, detail="AI service is unavailable")
    except Exception:
        # OpenAI outage, bad/expired key, quota: log it, give the app a clean
        # answer instead of a bare 500 page.
        logger.exception("AI generation failed")
        raise HTTPException(status_code=503, detail="AI service is unavailable. Please try again later.")
    return {"events": events}
