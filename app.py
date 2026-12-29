"""Main Flask application entry point for 3Dulpin."""

import mimetypes
from flask import Flask, jsonify, render_template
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
    app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 0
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

    @app.get("/")
    def landing_and_login():
        """Serve the Splash/Landing + 3D Login & Registration page."""
        return render_template("index.html", custom_domain=Config.CUSTOM_DOMAIN, app_base_url=Config.APP_BASE_URL)

    @app.get("/dashboard")
    def dashboard_page():
        """Serve the SaaS Dashboard shell (protected client-side & via API tokens)."""
        return render_template("dashboard.html", custom_domain=Config.CUSTOM_DOMAIN, app_base_url=Config.APP_BASE_URL)

    @app.get("/privacy")
    def privacy_policy_page():
        """Serve the Privacy Policy page."""
        return render_template("privacy.html", custom_domain=Config.CUSTOM_DOMAIN, app_base_url=Config.APP_BASE_URL)

    @app.get("/terms")
    def terms_conditions_page():
        """Serve the Terms and Conditions page."""
        return render_template("terms.html", custom_domain=Config.CUSTOM_DOMAIN, app_base_url=Config.APP_BASE_URL)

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
        return render_template("verify_land.html", ulpin=canon, land=land, history_count=history_count)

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
