"""PDF generators for Digital Land Certificates (QR-verified), Sale Receipts & Booking Receipts."""

import os
import tempfile
from datetime import datetime, timezone
from io import BytesIO
from typing import Any, Dict

import qrcode

try:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Image as RLImage
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    _REPORTLAB_AVAILABLE = True
    NAVY = colors.HexColor("#0F172A")
    TEAL = colors.HexColor("#0D9488")
    INDIGO = colors.HexColor("#4F46E5")
    GOLD = colors.HexColor("#B45309")
    SLATE_LIGHT = colors.HexColor("#F8FAFC")
    SLATE_BORDER = colors.HexColor("#CBD5E1")
    MUTED = colors.HexColor("#475569")
except ImportError:
    _REPORTLAB_AVAILABLE = False

try:
    from fpdf import FPDF
    from fpdf.enums import XPos, YPos

    _FPDF_AVAILABLE = True
except ImportError:
    _FPDF_AVAILABLE = False


def _sanitize_text(val: Any) -> str:
    s = str(val if val is not None else "-")
    s = s.replace("₹", "Rs ").replace("•", "-").replace("–", "-").replace("—", "-")
    return s.encode("latin-1", "replace").decode("latin-1")


def _make_qr_temp_file(payload: str) -> str:
    qr = qrcode.QRCode(
        version=1,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=4,
        border=2,
    )
    qr.add_data(payload)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0F172A", back_color="white")
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".png")
    img.save(tmp.name)
    tmp.close()
    return tmp.name


def _format_cert_date(raw_val: Any, fallback: str = "-") -> str:
    s = str(raw_val or "").strip()
    if not s:
        return fallback
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        return dt.strftime("%d %b %Y")
    except Exception:
        return s[:12]


def _fpdf_render_certificate(land: Dict[str, Any], verify_base_url: str = "") -> BytesIO:
    """Render an official-style landscape Digital Land Record Certificate PDF via FPDF2 with QR code."""
    from config import Config

    ulpin = str(land.get("ulpin", "-"))
    cert_no = str(land.get("certificateNo", f"CERT-{ulpin}-0001"))
    now_dt = datetime.now(timezone.utc)
    issue_date = now_dt.strftime("%d %b %Y")
    created_date = _format_cert_date(land.get("createdAt"), issue_date)
    raw_status = str(land.get("status", "Verified")).strip()
    status_lower = raw_status.lower()
    is_demo = bool(land.get("isDemo"))

    domain = (Config.CUSTOM_DOMAIN or "").strip() or "3dulpin.in"
    base_url = (verify_base_url or Config.APP_BASE_URL or f"https://{domain}").strip().rstrip("/")
    qr_payload = f"{base_url}/land/{ulpin}"
    verify_display_url = qr_payload.replace("https://", "").replace("http://", "")

    pdf = FPDF(orientation="L", unit="mm", format="A4")
    pdf.add_page()
    pdf.set_auto_page_break(auto=False)

    # 1. Outer certificate double border (297 x 210 mm landscape)
    pdf.set_fill_color(255, 255, 255)
    pdf.rect(0, 0, 297, 210, "F")
    pdf.set_draw_color(100, 116, 139)
    pdf.set_line_width(0.45)
    pdf.rect(6, 6, 285, 198)
    pdf.set_draw_color(15, 118, 110)
    pdf.set_line_width(0.4)
    pdf.rect(8.5, 8.5, 280, 193)

    # 2. Optional subtle diagonal SAMPLE watermark behind main table
    if is_demo:
        with pdf.rotation(angle=22, x=148.5, y=114):
            pdf.set_font("Helvetica", "B", 68)
            pdf.set_text_color(238, 242, 246)
            pdf.set_xy(55, 88)
            pdf.cell(187, 36, "SAMPLE", align="C")

    # 3. Header row: Brand mark (left) + Certificate No & Date of Issue (right)
    pdf.set_fill_color(15, 23, 42)
    pdf.rect(16, 14, 10, 10, "F")
    pdf.set_draw_color(20, 184, 166)
    pdf.set_line_width(0.55)
    pdf.rect(18.5, 16.5, 5, 5)

    pdf.set_xy(28.5, 14.2)
    pdf.set_font("Helvetica", "B", 11.5)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(65, 5, "3D ULPIN", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_xy(28.5, 19.3)
    pdf.set_font("Helvetica", "", 8)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(75, 4, "Digital land and house records")

    pdf.set_xy(195, 13.5)
    pdf.set_font("Helvetica", "B", 6.5)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(86, 3.5, "CERTIFICATE NO.", align="R")
    pdf.set_xy(195, 17)
    pdf.set_font("Helvetica", "B", 9.5)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(86, 4.5, _sanitize_text(cert_no), align="R")
    pdf.set_xy(195, 22)
    pdf.set_font("Helvetica", "B", 6.5)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(86, 3.5, "DATE OF ISSUE", align="R")
    pdf.set_xy(195, 25.5)
    pdf.set_font("Helvetica", "B", 9)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(86, 4.5, _sanitize_text(issue_date), align="R")

    # 4. Centered Title & Teal Divider Bar
    pdf.set_xy(16, 32)
    pdf.set_font("Helvetica", "B", 20)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(265, 9, "Digital Land Record Certificate", align="C")
    pdf.set_xy(16, 41.5)
    pdf.set_font("Helvetica", "", 9.2)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(265, 5, "Record of property details and ownership history stored on 3D ULPIN", align="C")
    pdf.set_fill_color(15, 118, 110)
    pdf.rect(140, 48.2, 17, 0.9, "F")

    # 5. Two Top Callout Cards (ULPIN left, Registered Owner right)
    # Left card: ULPIN
    pdf.set_fill_color(248, 250, 252)
    pdf.set_draw_color(226, 232, 240)
    pdf.set_line_width(0.3)
    pdf.rect(16, 53.5, 127, 21, "DF")
    pdf.set_fill_color(15, 118, 110)
    pdf.rect(16, 53.5, 1.6, 21, "F")
    pdf.set_xy(21, 56.2)
    pdf.set_font("Helvetica", "B", 6.8)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(118, 3.8, "UNIQUE LAND PARCEL IDENTIFICATION NUMBER (ULPIN)")
    pdf.set_xy(21, 61.5)
    pdf.set_font("Helvetica", "B", 16)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(118, 8.5, _sanitize_text(ulpin))

    # Right card: Registered Owner
    pdf.set_fill_color(248, 250, 252)
    pdf.set_draw_color(226, 232, 240)
    pdf.rect(153, 53.5, 128, 21, "DF")
    pdf.set_fill_color(15, 23, 42)
    pdf.rect(153, 53.5, 1.6, 21, "F")
    pdf.set_xy(158, 56.2)
    pdf.set_font("Helvetica", "B", 6.8)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(118, 3.8, "REGISTERED OWNER")
    pdf.set_xy(158, 61)
    pdf.set_font("Helvetica", "B", 14.5)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(118, 7, _sanitize_text(land.get("contactName", "-"))[:34])
    pdf.set_xy(158, 68.5)
    pdf.set_font("Helvetica", "", 7.2)
    pdf.set_text_color(100, 116, 139)
    owner_sub = (
        f"Demo sample holder · Phone: {land.get('contactPhone', '-')}"
        if is_demo
        else f"Registered holder · Phone: {land.get('contactPhone', '-')}"
    )
    pdf.cell(118, 4, _sanitize_text(owner_sub))

    # 6. Main Body Left: 2x4 Property Details Grid (y=80..136)
    area_val = land.get("area", "-")
    try:
        area_fmt = f"{int(float(area_val)):,}" if float(area_val).is_integer() else f"{float(area_val):,.2f}"
    except Exception:
        area_fmt = str(area_val)
    area_text = f"{area_fmt} {land.get('areaUnit', 'sq ft')}"

    survey_text = _sanitize_text(land.get("surveyNumber", "-"))
    if land.get("hissa"):
        survey_text = f"{survey_text} (Hissa {land.get('hissa')})"

    locality_parts = [p for p in [land.get("village") or land.get("locality") or land.get("address"), land.get("district") or land.get("city")] if p]
    locality_text = ", ".join(str(p) for p in locality_parts) or "Belagavi, Karnataka"

    lat_val = land.get("lat")
    lng_val = land.get("lng")
    coords_text = f"{float(lat_val):.4f}, {float(lng_val):.4f}" if lat_val is not None and lng_val is not None else "-"

    if status_lower == "verified":
        ver_status_text = "Verified by administrator"
        ver_status_color = (15, 118, 110)
    elif status_lower in ("disputed", "rejected"):
        ver_status_text = f"{raw_status} by administrator"
        ver_status_color = (220, 38, 38)
    else:
        ver_status_text = "Not yet verified by an administrator"
        ver_status_color = (180, 83, 9)

    grid_rows = [
        ("PROPERTY TYPE", _sanitize_text(land.get("landType") or land.get("propertyType") or "Residential"), "SURVEY NUMBER", survey_text),
        ("AREA", _sanitize_text(area_text), "FLOORS", _sanitize_text(str(land.get("floors", 1)))),
        ("LOCALITY", _sanitize_text(locality_text)[:34], "LATITUDE, LONGITUDE", _sanitize_text(coords_text)),
        ("RECORD CREATED", _sanitize_text(created_date), "VERIFICATION STATUS", ver_status_text),
    ]

    y_cursor = 81
    for idx, (lbl1, val1, lbl2, val2) in enumerate(grid_rows):
        pdf.set_xy(16, y_cursor)
        pdf.set_font("Helvetica", "B", 6.6)
        pdf.set_text_color(100, 116, 139)
        pdf.cell(62, 3.6, lbl1)
        pdf.set_xy(78, y_cursor)
        pdf.cell(66, 3.6, lbl2)

        pdf.set_xy(16, y_cursor + 4)
        pdf.set_font("Helvetica", "B", 9.5)
        pdf.set_text_color(15, 23, 42)
        pdf.cell(60, 5.2, val1[:28])

        pdf.set_xy(78, y_cursor + 4)
        if idx == 3:
            pdf.set_font("Helvetica", "B", 8.2)
            pdf.set_text_color(*ver_status_color)
        else:
            pdf.set_font("Helvetica", "B", 9.5)
            pdf.set_text_color(15, 23, 42)
        pdf.cell(66, 5.2, val2[:46])

        if idx < 3:
            pdf.set_draw_color(226, 232, 240)
            pdf.set_line_width(0.25)
            pdf.line(16, y_cursor + 11.2, 143, y_cursor + 11.2)
        y_cursor += 13.8

    # 7. Main Body Right: Ownership History Table (x=153..281)
    pdf.set_xy(153, 81)
    pdf.set_font("Helvetica", "B", 7)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(128, 4, "OWNERSHIP HISTORY")

    pdf.set_xy(153, 86)
    pdf.set_fill_color(15, 23, 42)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("Helvetica", "B", 7.8)
    pdf.cell(26, 6.8, "  Year", fill=True)
    pdf.cell(102, 6.8, "Owner & Record Note", fill=True)

    history = land.get("ownerHistory") or [
        {"ownerName": f"{land.get('contactName', '-')} (current)", "transferType": "Current Registered Holder", "date": created_date}
    ]
    hy = 92.8
    for h_idx, entry in enumerate(history[:4]):
        raw_d = str(entry.get("date") or entry.get("transferDate") or created_date)
        yr = raw_d[:4] if len(raw_d) >= 4 and raw_d[:4].isdigit() else _format_cert_date(raw_d, "-")
        owner_label = _sanitize_text(entry.get("ownerName") or entry.get("toName") or "-")
        if h_idx == len(history[:4]) - 1 and "(current)" not in owner_label.lower():
            owner_label = f"{owner_label} (current)"
        elif entry.get("transferType"):
            owner_label = f"{owner_label} - {_sanitize_text(entry.get('transferType'))}"

        fill_row = h_idx % 2 == 1
        if fill_row:
            pdf.set_fill_color(248, 250, 252)
        else:
            pdf.set_fill_color(255, 255, 255)
        pdf.rect(153, hy, 128, 8.2, "F")
        pdf.set_draw_color(226, 232, 240)
        pdf.line(153, hy + 8.2, 281, hy + 8.2)

        pdf.set_xy(155, hy + 1.6)
        pdf.set_font("Helvetica", "B", 8.5)
        pdf.set_text_color(15, 23, 42)
        pdf.cell(24, 5, _sanitize_text(yr))

        pdf.set_xy(179, hy + 1.6)
        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_text_color(51, 65, 85)
        pdf.cell(100, 5, owner_label[:54])
        hy += 8.2

    # Subtle separator above bottom verification strip
    pdf.set_draw_color(226, 232, 240)
    pdf.line(16, 139, 281, 139)

    # 8. Bottom Left: Server-Generated QR Code + Verification URL
    qr_path = _make_qr_temp_file(qr_payload)
    pdf.set_draw_color(15, 23, 42)
    pdf.set_line_width(0.35)
    pdf.rect(16, 144.5, 29, 29)
    pdf.image(qr_path, x=17, y=145.5, w=27, h=27)
    try:
        os.remove(qr_path)
    except Exception:
        pass

    pdf.set_xy(49, 145)
    pdf.set_font("Helvetica", "B", 6.8)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(94, 4, "VERIFY THIS RECORD")
    pdf.set_xy(49, 149.5)
    pdf.set_font("Helvetica", "", 8.5)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(94, 4.5, "Scan the code or search the ULPIN on the website.")
    pdf.set_xy(49, 155)
    pdf.set_font("Helvetica", "B", 8.8)
    pdf.set_text_color(15, 118, 110)
    pdf.cell(94, 5, _sanitize_text(verify_display_url)[:46])
    pdf.set_xy(49, 162.5)
    pdf.set_font("Helvetica", "", 7.3)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(94, 4, "Generated automatically by 3D ULPIN. Khata: " + _sanitize_text(land.get("khataNumber", "KH-101")))

    # 9. Bottom Right: Admin Verification Box
    pdf.set_fill_color(255, 255, 255)
    pdf.set_draw_color(203, 213, 225)
    pdf.set_line_width(0.3)
    pdf.rect(153, 144.5, 128, 29, "DF")

    pdf.set_xy(157, 147)
    pdf.set_font("Helvetica", "B", 6.8)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(85, 3.8, "ADMIN VERIFICATION")

    if status_lower == "verified":
        ver_by = str(land.get("verifiedBy") or "3D ULPIN Registry Admin")
        if ver_by == "demo_admin":
            ver_by = "Quantum Admin (3D ULPIN)"
        ver_on = _format_cert_date(land.get("verifiedAt") or land.get("createdAt"), issue_date)
        ver_note = f"Hash: {land.get('digitalSignatureHash', 'SHA256:3DULPIN-VERIFIED')}"
        badge_fill = (220, 252, 231)
        badge_fg = (21, 128, 61)
        badge_lbl = "APPROVED"
    elif status_lower in ("disputed", "rejected"):
        ver_by = str(land.get("verifiedBy") or "3D ULPIN Registry Admin")
        ver_on = _format_cert_date(land.get("verifiedAt"), issue_date)
        ver_note = str(land.get("verificationNotes") or "Flagged during admin review.")
        badge_fill = (254, 226, 226)
        badge_fg = (185, 28, 28)
        badge_lbl = raw_status.upper()
    else:
        ver_by = "not verified"
        ver_on = "not verified"
        ver_note = "A badge appears here once an admin approves the documents."
        badge_fill = (254, 243, 199)
        badge_fg = (180, 83, 9)
        badge_lbl = "PENDING"

    pdf.set_fill_color(*badge_fill)
    pdf.rect(246, 146.8, 30, 5.5, "F")
    pdf.set_xy(246, 147.2)
    pdf.set_font("Helvetica", "B", 7)
    pdf.set_text_color(*badge_fg)
    pdf.cell(30, 4.8, badge_lbl, align="C")

    pdf.set_xy(157, 152.5)
    pdf.set_font("Helvetica", "B", 8.5)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(120, 4.8, _sanitize_text(f"Verified by: {ver_by}"))
    pdf.set_xy(157, 158)
    pdf.cell(120, 4.8, _sanitize_text(f"Verified on: {ver_on}"))
    pdf.set_xy(157, 165)
    pdf.set_font("Helvetica", "", 7.2)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(120, 4, _sanitize_text(ver_note)[:68])

    # 10. Bottom Full-Width Dark-Navy Attribution & Disclaimer Strip
    pdf.set_fill_color(15, 23, 42)
    pdf.rect(16, 179, 265, 11.5, "F")
    pdf.set_xy(16, 181.8)
    pdf.set_font("Helvetica", "B", 8.3)
    pdf.set_text_color(255, 255, 255)
    pdf.cell(
        265,
        6,
        "Informational copy. 3D ULPIN is a student project, not an official government service. This certificate is not proof of title.  |  Powered by Quantum Coders",
        align="C",
    )

    return BytesIO(bytes(pdf.output()))


def _fpdf_render_table(title: str, subtitle: str, badge: str, rows: list, footer: str) -> BytesIO:
    """Render a clean branded PDF using fpdf2."""
    pdf = FPDF()
    pdf.add_page()
    pdf.set_auto_page_break(auto=True, margin=15)

    pdf.set_fill_color(15, 23, 42)
    pdf.rect(10, 10, 190, 26, "F")
    pdf.set_fill_color(20, 184, 166)
    pdf.rect(150, 10, 50, 26, "F")

    pdf.set_xy(14, 14)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(130, 8, _sanitize_text(title), new_x="LMARGIN", new_y="NEXT")
    pdf.set_x(14)
    pdf.set_font("Helvetica", "", 9)
    pdf.cell(130, 6, _sanitize_text(subtitle)[:75])

    pdf.set_xy(152, 18)
    pdf.set_text_color(15, 23, 42)
    pdf.set_font("Helvetica", "B", 9)
    pdf.cell(46, 8, _sanitize_text(badge), align="C")

    pdf.set_y(44)
    pdf.set_text_color(15, 23, 42)

    for label, val in rows:
        pdf.set_font("Helvetica", "B", 9.5)
        pdf.set_fill_color(241, 245, 249)
        pdf.cell(58, 8, _sanitize_text(label)[:32], border=1, fill=True)
        pdf.set_font("Helvetica", "", 9.5)
        pdf.cell(132, 8, _sanitize_text(val)[:72], border=1, new_x="LMARGIN", new_y="NEXT")

    pdf.ln(6)
    pdf.set_font("Helvetica", "I", 8.5)
    pdf.set_text_color(71, 85, 105)
    pdf.multi_cell(190, 5, _sanitize_text(footer))
    pdf.ln(5)
    pdf.set_fill_color(15, 23, 42)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("Helvetica", "B", 9.5)
    pdf.cell(190, 8, "Powered by Quantum Coders", align="C", fill=True)

    raw_bytes = pdf.output()
    return BytesIO(bytes(raw_bytes))


def _build_header(story: list, subtitle: str, badge_text: str) -> None:
    """Append a branded 3D ULPIN ReportLab header block."""
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "BrandTitle", parent=styles["Heading1"], fontName="Helvetica-Bold", fontSize=18, textColor=colors.white, spaceAfter=4
    )
    sub_style = ParagraphStyle(
        "BrandSub", parent=styles["Normal"], fontName="Helvetica", fontSize=9.5, textColor=colors.HexColor("#CBD5E1")
    )
    badge_style = ParagraphStyle(
        "BrandBadge", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8.5, textColor=colors.white, alignment=1
    )

    header_table = Table(
        [[[Paragraph("3DULPIN DIGITAL REGISTRY", title_style), Paragraph(subtitle, sub_style)], Paragraph(badge_text, badge_style)]],
        colWidths=[132 * mm, 43 * mm],
    )
    header_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, 0), NAVY),
                ("BACKGROUND", (1, 0), (1, 0), TEAL),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 12),
                ("RIGHTPADDING", (0, 0), (-1, -1), 12),
                ("TOPPADDING", (0, 0), (-1, -1), 12),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 12),
            ]
        )
    )
    story.append(header_table)
    story.append(Spacer(1, 10))


def generate_land_record_pdf(land: Dict[str, Any], verify_base_url: str = "") -> BytesIO:
    """Generate a Digital Land Record Certificate PDF (with QR code & official extract layout)."""
    if _FPDF_AVAILABLE:
        return _fpdf_render_certificate(land, verify_base_url=verify_base_url)

    if not _REPORTLAB_AVAILABLE:
        raise RuntimeError("Install reportlab or fpdf2 to generate PDFs.")

    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    ulpin = str(land.get("ulpin", "-"))
    cert_no = str(land.get("certificateNo", f"KA-BGM-ULPIN-2026-{ulpin[-4:]}"))
    boundaries = land.get("boundaries") or {}

    details_data = [
        ["Certificate Number", cert_no],
        ["Unique Land PIN (ULPIN)", ulpin],
        ["Verification Status", str(land.get("status", "Verified")).upper()],
        ["Property Title", str(land.get("title", "-"))],
        ["Registered Owner", f"{land.get('contactName', '-')} ({land.get('contactPhone', '-')})"],
        ["Survey / Hissa No.", f"{land.get('surveyNumber', '-')} / {land.get('hissa', '1')}"],
        ["Khata / RTC Year", f"{land.get('khataNumber', 'KH-101')} / {land.get('rtcYear', '2025-2026')}"],
        ["Village / Taluka", f"{land.get('village', land.get('locality', '-'))}, {land.get('taluka', 'Belagavi')}"],
        ["District & PIN", f"{land.get('district', 'Belagavi')} - {land.get('pinCode', '590009')}"],
        ["Area & Category", f"{land.get('area', '-')} {land.get('areaUnit', 'sq ft')} · {land.get('landType', 'Residential')}"],
        ["Geo Coordinates", f"Lat {land.get('lat', '-')}, Lng {land.get('lng', '-')}"],
        ["Boundaries (N/S/E/W)", f"N: {boundaries.get('north', 'Road')} | S: {boundaries.get('south', 'Plot')} | E: {boundaries.get('east', 'Boundary')} | W: {boundaries.get('west', 'Lane')}"],
    ]
    footer = (
        f"Demo Certificate Notice: Generated digitally by 3DULPIN on {generated_at}. "
        "This is a platform-generated digital summary for demonstration and not an official court-certified land deed."
    )

    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=f"3DULPIN Digital Certificate - {ulpin}",
    )
    styles = getSampleStyleSheet()
    section_style = ParagraphStyle("SectionHeader", parent=styles["Heading3"], fontName="Helvetica-Bold", fontSize=11.5, textColor=NAVY, spaceBefore=8, spaceAfter=5)
    muted_style = ParagraphStyle("MutedText", parent=styles["Normal"], fontName="Helvetica", fontSize=8.5, textColor=MUTED, leading=12)

    story = []
    _build_header(story, "Digital Land Record Certificate (Karnataka Belagavi Node)", "DIGITAL EXTRACT")

    qr_path = _make_qr_temp_file(f"3DULPIN|{ulpin}|{cert_no}")
    qr_img = RLImage(qr_path, width=28 * mm, height=28 * mm)
    banner_tbl = Table(
        [[Paragraph(f"<b>ULPIN:</b> {ulpin}<br/><b>Certificate:</b> {cert_no}", styles["Normal"]), qr_img]],
        colWidths=[135 * mm, 40 * mm],
    )
    banner_tbl.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("BACKGROUND", (0, 0), (-1, -1), SLATE_LIGHT), ("BOX", (0, 0), (-1, -1), 0.75, TEAL), ("PADDING", (0, 0), (-1, -1), 6)]))
    story.append(banner_tbl)
    story.append(Paragraph("1. Parcel & Cadastral Details", section_style))

    details_table = Table(details_data, colWidths=[52 * mm, 123 * mm])
    details_table.setStyle(
        TableStyle([
            ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, -1), 9),
            ("TEXTCOLOR", (0, 0), (-1, -1), NAVY),
            ("BACKGROUND", (0, 0), (0, -1), SLATE_LIGHT),
            ("GRID", (0, 0), (-1, -1), 0.5, SLATE_BORDER),
            ("PADDING", (0, 0), (-1, -1), 5),
        ])
    )
    story.append(details_table)
    story.append(Spacer(1, 10))
    story.append(Paragraph("2. Ownership History Chain", section_style))
    history = land.get("ownerHistory") or []
    history_rows = [["Owner Name", "Transfer Type", "Recorded Date", "Status"]]
    for entry in history:
        history_rows.append([
            str(entry.get("ownerName", entry.get("toName", "-"))),
            str(entry.get("transferType", "Registered")),
            str(entry.get("date", entry.get("recordedAt", "-")))[:19].replace("T", " "),
            str(entry.get("status", "Verified")),
        ])
    hist_table = Table(history_rows, colWidths=[55 * mm, 45 * mm, 45 * mm, 30 * mm])
    hist_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), INDIGO),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8.5),
        ("GRID", (0, 0), (-1, -1), 0.5, SLATE_BORDER),
        ("PADDING", (0, 0), (-1, -1), 5),
    ]))
    story.append(hist_table)
    story.append(Spacer(1, 12))
    story.append(Paragraph(footer, muted_style))
    story.append(Spacer(1, 8))
    brand_footer_style = ParagraphStyle("BrandFooter", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9.5, textColor=NAVY, alignment=1)
    story.append(Paragraph("Powered by Quantum Coders", brand_footer_style))

    doc.build(story)
    try:
        os.remove(qr_path)
    except Exception:
        pass
    buffer.seek(0)
    return buffer


def generate_transaction_receipt_pdf(tx: Dict[str, Any]) -> BytesIO:
    """Generate a Land Sale Transaction Receipt PDF."""
    rows = [
        ["Receipt No", str(tx.get("receiptNo", tx.get("id", "-")))],
        ["Parcel Title", str(tx.get("parcelTitle", "-"))],
        ["Buyer", f"{tx.get('buyerName', '-')} ({tx.get('buyerEmail', '-')})"],
        ["Land Owner", f"{tx.get('sellerName', '-')} ({tx.get('sellerEmail', '-')})"],
        ["Amount Paid", f"Rs {int(float(tx.get('amount', 0))):,}"],
        ["Payment Mode", str(tx.get("paymentMode", "Mock UPI / NetBanking"))],
        ["Payment Reference", str(tx.get("paymentRef", "-"))],
        ["Ownership Transfer", "COMPLETED"],
        ["Date", str(tx.get("createdAt", "-"))[:19].replace("T", " ")],
    ]
    footer = "Demo / Mock Data Notice: Simulated land transfer receipt generated by 3DULPIN."

    if not _REPORTLAB_AVAILABLE:
        if not _FPDF_AVAILABLE:
            raise RuntimeError("Install reportlab or fpdf2 to generate PDFs.")
        return _fpdf_render_table("3DULPIN", "Land Transfer & Payment Receipt", "TRANSFER DONE", rows, footer)

    buffer = BytesIO()
    doc = SimpleDocTemplate(buffer, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=16 * mm, bottomMargin=16 * mm)
    styles = getSampleStyleSheet()
    section_style = ParagraphStyle("Sec", parent=styles["Heading3"], fontName="Helvetica-Bold", fontSize=12, textColor=NAVY, spaceBefore=10, spaceAfter=6)
    muted_style = ParagraphStyle("Mut", parent=styles["Normal"], fontName="Helvetica", fontSize=9, textColor=MUTED)
    story = []
    _build_header(story, "Land Purchase & Ownership Transfer Receipt", "PAID & TRANSFERRED")
    story.append(Paragraph("Transaction Summary", section_style))
    table = Table(rows, colWidths=[58 * mm, 117 * mm])
    table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 9.5),
        ("BACKGROUND", (0, 0), (0, -1), SLATE_LIGHT),
        ("GRID", (0, 0), (-1, -1), 0.5, SLATE_BORDER),
        ("PADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(table)
    story.append(Spacer(1, 14))
    story.append(Paragraph(footer, muted_style))
    story.append(Spacer(1, 8))
    story.append(Paragraph("<b>Powered by Quantum Coders</b>", ParagraphStyle("BrandFooterTx", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9.5, textColor=NAVY, alignment=1)))
    doc.build(story)
    buffer.seek(0)
    return buffer


def generate_booking_receipt_pdf(booking: Dict[str, Any]) -> BytesIO:
    """Generate a PDF payment & booking receipt for student housing."""
    rows = [
        ["Receipt / Booking ID", str(booking.get("receiptNo", booking.get("id", "-")))],
        ["Payment Status", str(booking.get("status", "confirmed")).upper()],
        ["Payment Reference", str(booking.get("razorpayPaymentId", booking.get("paymentRef", "-")))],
        ["Booking Date", str(booking.get("createdAt", "-"))[:19].replace("T", " ")],
        ["Student Name", str(booking.get("studentName", "-"))],
        ["Student Email", str(booking.get("studentEmail", "-"))],
        ["Accommodation", f"{booking.get('accommodationTitle', '-')} ({booking.get('buildingType', booking.get('accommodationType', 'PG'))})"],
        ["Property Address", str(booking.get('accommodationAddress', '-'))],
        ["Move-in Date", str(booking.get("moveInDate", "-"))],
        ["Duration", f"{booking.get('months', 1)} Month(s)"],
        ["Monthly Rent", f"Rs {int(float(booking.get('monthlyRent', 0))):,}"],
        ["Total Amount Paid", f"Rs {int(float(booking.get('amount', 0))):,}"],
        ["PG Owner Contact", f"{booking.get('ownerName', '-')} ({booking.get('ownerPhone', '-')})"],
    ]
    footer = "Demo / Mock Data Notice: Protected by 3DULPIN Zero-Offline-Deposit policy."

    if not _REPORTLAB_AVAILABLE:
        if not _FPDF_AVAILABLE:
            raise RuntimeError("Install reportlab or fpdf2 to generate PDFs.")
        return _fpdf_render_table("3DULPIN", "Student Housing Booking Receipt", "CONFIRMED", rows, footer)

    buffer = BytesIO()
    doc = SimpleDocTemplate(buffer, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=16 * mm, bottomMargin=16 * mm)
    styles = getSampleStyleSheet()
    section_style = ParagraphStyle("SectionHeader", parent=styles["Heading3"], fontName="Helvetica-Bold", fontSize=12, textColor=NAVY, spaceBefore=10, spaceAfter=6)
    muted_style = ParagraphStyle("MutedText", parent=styles["Normal"], fontName="Helvetica", fontSize=9, textColor=MUTED)
    story = []
    _build_header(story, "Student Housing Booking & Payment Receipt", "PAID & CONFIRMED")
    story.append(Paragraph("Booking & Payment Summary", section_style))
    table = Table(rows, colWidths=[58 * mm, 117 * mm])
    table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 9.5),
        ("BACKGROUND", (0, 0), (0, -1), SLATE_LIGHT),
        ("GRID", (0, 0), (-1, -1), 0.5, SLATE_BORDER),
        ("PADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(table)
    story.append(Spacer(1, 14))
    story.append(Paragraph(footer, muted_style))
    story.append(Spacer(1, 8))
    story.append(Paragraph("<b>Powered by Quantum Coders</b>", ParagraphStyle("BrandFooterBk", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9.5, textColor=NAVY, alignment=1)))
    doc.build(story)
    buffer.seek(0)
    return buffer
