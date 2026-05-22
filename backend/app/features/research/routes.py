from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import FileResponse

from app.features.auth.service import get_user_from_authorization, is_admin
from app.features.research.export_service import export_research_materials, export_materials_zip


def get_router():
    router = APIRouter()

    def require_admin(authorization: str | None):
        user = get_user_from_authorization(authorization)
        if not user:
            raise HTTPException(status_code=401, detail="invalid token")
        if not is_admin(user):
            raise HTTPException(status_code=403, detail="admin required")
        return user

    @router.get("/research/export/materials")
    def export_materials(authorization: str | None = Header(default=None)):
        require_admin(authorization)
        result = export_research_materials()
        return {
            "ok": True,
            "exportDir": result.get("export_dir"),
            "total": result.get("total"),
            "missingRaw": result.get("missing_raw"),
            "missingNormalized": result.get("missing_normalized"),
        }

    @router.get("/research/export/materials.zip")
    def export_materials_zip_route(authorization: str | None = Header(default=None)):
        require_admin(authorization)
        try:
            result = export_materials_zip()
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"zip export failed: {e}")
        return FileResponse(
            path=result.get("zip_path"),
            media_type="application/zip",
            filename=result.get("zip_name"),
        )

    return router

