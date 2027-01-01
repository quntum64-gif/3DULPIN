"""Main Flask application entry point for 3Dulpin."""

import mimetypes
from flask import Flask, Response, jsonify, render_template, request
from xml.sax.saxutils import escape as xml_escape
from flask_cors import CORS
from werkzeug.middleware.proxy_fix import ProxyFix

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")

from admin import admin_api_bp, admin_bp
from config import Config
from routes.auth_routes import auth_bp
from routes.booking_routes import booking_bp
from routes.dashboard_routes import dashboard_bp
from routes.housing_routes import housing_bp
from routes.land_routes import land_bp, market_bp
from services.supabase_service import get_db, init_supabase, supabase_status


def create_app() -> Flask:
    """Create and configure the 3Dulpin Flask application."""
    app = Flask(__name__, static_folder="static", template_folder="templates")
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
    app.config["SECRET_KEY"] = Config.SECRET_KEY
    app.config["SESSION_COOKIE_HTTPONLY"] = Config.SESSION_COOKIE_HTTPONLY
    app.config["SESSION_COOKIE_SAMESITE"] = Config.SESSION_COOKIE_SAMESITE
    app.config["SESSION_COOKIE_SECURE"] = Config.SESSION_COOKIE_SECURE
    app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 31536000 if Config.IS_PRODUCTION else 0
    app.config["TEMPLATES_AUTO_RELOAD"] = not Config.IS_PRODUCTION
    if Config.CORS_ORIGINS:
        CORS(app, resources={r"/api/*": {"origins": Config.CORS_ORIGINS}}, supports_credentials=True)
    else:
        CORS(app, resources={r"/api/*": {"origins": []}})

    @app.after_request
    def apply_security_and_cache_headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "SAMEORIGIN"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        if not Config.IS_PRODUCTION:
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            response.headers["Pragma"] = "no-cache"
        elif request.path.startswith(("/static/", "/admin/static/")) and response.status_code == 200:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response

    init_supabase()

    # Register REST API blueprints & separate Admin Panel blueprint
    app.register_blueprint(auth_bp)
    app.register_blueprint(land_bp)
    app.register_blueprint(market_bp)
    app.register_blueprint(housing_bp)
    app.register_blueprint(booking_bp)
    app.register_blueprint(dashboard_bp)
    app.register_blueprint(admin_bp)
    app.register_blueprint(admin_api_bp)

    def _site_url() -> str:
        """Single canonical origin from APP_BASE_URL, CUSTOM_DOMAIN, or active request host."""
        if Config.APP_BASE_URL:
            return Config.APP_BASE_URL.rstrip("/")
        if Config.CUSTOM_DOMAIN:
            return f"https://{Config.CUSTOM_DOMAIN.strip().rstrip('/')}"
        return request.host_url.rstrip("/")

    def _seo_ctx(path: str = "/") -> dict:
        base = _site_url()
        clean_path = path if path.startswith("/") else f"/{path}"
        pub_cfg = Config.public_config()
        pub_cfg["supabaseStatus"] = supabase_status()
        return {
            "custom_domain": Config.CUSTOM_DOMAIN,
            "app_base_url": Config.APP_BASE_URL,
            "site_url": base,
            "canonical_url": f"{base}{clean_path}",
            "og_image_url": f"{base}/static/images/login_hero_parcel.jpg",
            "google_site_verification": Config.GOOGLE_SITE_VERIFICATION,
            "public_config_json": pub_cfg,
        }

    @app.get("/")
    def landing_and_login():
        """Serve the Splash/Landing + 3D Login & Registration page."""
        return render_template("index.html", **_seo_ctx("/"))

    @app.get("/dashboard")
    def dashboard_page():
        """Serve the SaaS Dashboard shell (protected client-side & via API tokens)."""
        return render_template("dashboard.html", **_seo_ctx("/dashboard"))

    @app.get("/privacy")
    def privacy_policy_page():
        """Serve the Privacy Policy page."""
        return render_template("privacy.html", **_seo_ctx("/privacy"))

    @app.get("/terms")
    def terms_conditions_page():
        """Serve the Terms and Conditions page."""
        return render_template("terms.html", **_seo_ctx("/terms"))

    @app.get("/land/<ulpin>")
    @app.get("/verify/<ulpin>")
    def verify_land_qr_page(ulpin: str):
        """Public read-only QR verification page for a ULPIN digital land certificate."""
        canon = str(ulpin or "").strip().upper()
        db = get_db()
        if hasattr(db, "invalidate_all"):
            db.invalidate_all()
        land = None
        history_count = 0
        snap = db.collection("lands").document(canon).get()
        if snap.exists:
            land = snap.to_dict() or {}
            land["id"] = snap.id
        else:
            for item_snap in db.collection("lands").stream():
                row = item_snap.to_dict() or {}
                if str(row.get("ulpin") or "").strip().upper() == canon:
                    land = row
                    land["id"] = item_snap.id
                    break
        if land:
            ulpin_key = str(land.get("ulpin") or canon).strip().upper()
            history_count = sum(
                1 for _ in db.collection("ownership_history").where("ulpin", "==", ulpin_key).stream()
            )
            seo_ulpin = ulpin_key
        else:
            seo_ulpin = canon
        return render_template(
            "verify_land.html",
            ulpin=canon,
            land=land,
            history_count=history_count,
            **_seo_ctx(f"/land/{seo_ulpin}"),
        )

    @app.get("/robots.txt")
    def robots_txt():
        """Serve robots.txt allowing public pages and pointing to sitemap.xml."""
        base = _site_url()
        body = (
            "User-agent: *\n"
            "Allow: /\n"
            "Allow: /privacy\n"
            "Allow: /terms\n"
            "Allow: /land/\n"
            "Disallow: /dashboard\n"
            "Disallow: /admin/\n"
            "Disallow: /api/\n"
            f"\nSitemap: {base}/sitemap.xml\n"
        )
        return Response(body, mimetype="text/plain; charset=utf-8")

    @app.get("/sitemap.xml")
    def sitemap_xml():
        """Serve dynamic XML sitemap with public indexable pages and live ULPIN land pages only."""
        base = _site_url()
        urls = [
            (f"{base}/", "", "weekly", "1.0"),
            (f"{base}/privacy", "", "monthly", "0.3"),
            (f"{base}/terms", "", "monthly", "0.3"),
        ]
        try:
            db = get_db()
            seen = set()
            for snap in db.collection("lands").stream():
                row = snap.to_dict() or {}
                u = str(row.get("ulpin") or "").strip().upper()
                if not u or u in seen:
                    continue
                seen.add(u)
                raw_dt = str(row.get("updatedAt") or row.get("createdAt") or "")[:10]
                lastmod = raw_dt if len(raw_dt) == 10 and raw_dt[4] == "-" and raw_dt[7] == "-" else ""
                urls.append((f"{base}/land/{u}", lastmod, "weekly", "0.7"))
        except Exception:
            pass

        parts = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
        for loc, lastmod, changefreq, priority in urls:
            parts.append("  <url>")
            parts.append(f"    <loc>{xml_escape(loc)}</loc>")
            if lastmod:
                parts.append(f"    <lastmod>{xml_escape(lastmod)}</lastmod>")
            parts.append(f"    <changefreq>{changefreq}</changefreq>")
            parts.append(f"    <priority>{priority}</priority>")
            parts.append("  </url>")
        parts.append("</urlset>")
        return Response("\n".join(parts) + "\n", mimetype="application/xml; charset=utf-8")

    @app.get("/api/public-config")
    def public_config():
        """Expose safe public Supabase, Mapbox, and Razorpay key configuration."""
        cfg = Config.public_config()
        cfg["supabaseStatus"] = supabase_status()
        return jsonify(cfg)

    @app.get("/api/health")
    def health_check():
        """Simple service readiness check."""
        return jsonify({"status": "ok", "service": "3Dulpin", "supabase": supabase_status()})

    @app.errorhandler(RuntimeError)
    def handle_runtime_error(err):
        return jsonify({"error": str(err)}), 503

    @app.errorhandler(404)
    def handle_not_found(_err):
        return jsonify({"error": "Endpoint not found."}), 404

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=Config.PORT, debug=Config.DEBUG)
