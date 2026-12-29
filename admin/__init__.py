"""Separate Admin Panel package for 3Dulpin sharing the main Flask & Supabase backend."""

from admin.routes import admin_api_bp, admin_bp

__all__ = ["admin_bp", "admin_api_bp"]
