from fastapi import FastAPI
from app.routes.api_service import router
import uvicorn

# No public API docs in production.
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

app.include_router(router, prefix="/api/v1")
app.add_api_route("/", endpoint=lambda: {"message": "AI Service is running"}, methods=["GET"])

if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=2007)
