"""RC reading: typed OCR line lists in, fields out. Unsure fields are null; nothing is guessed."""
from app.identity_ocr import parse_rc


def L(*texts, conf=0.93):
    return [(t, conf) for t in texts]


def test_smart_card_front_and_back():
    front = L("INDIAN UNION DRIVING", "Regn. No: MH12AB1234", "Date of Regn: 15-03-2021", "Chassis No: MA3FJEB1S00123456", "Engine No: K12MN1234567",
              "Owner Name: RAHUL SHARMA", "Maker's Name: MARUTI SUZUKI INDIA LTD", "Model: SWIFT VXI", "Fuel Used: PETROL", "Colour: WHITE")
    r = parse_rc({"front": front})
    f = r["fields"]
    assert f["registration_no"]["value"] == "MH12AB1234" and f["registration_no"]["source"] == "front"
    assert f["chassis_no"]["value"] == "MA3FJEB1S00123456" and f["chassis_no"]["full"] is True and r["chassis_last6"] == "123456"
    assert f["engine_no"]["value"] == "K12MN1234567"
    assert f["maker"]["value"] == "Maruti Suzuki India Ltd" and f["model"]["value"] == "Swift VXI"
    assert f["fuel"]["value"] == "Petrol" and f["colour"]["value"] == "White"
    assert f["registration_date"]["value"] == "2021-03-15" and f["year"]["value"] == 2021
    assert f["owner_name"]["value"] == "Rahul Sharma" and r["readable"] is True


def test_paper_rc_values_on_the_next_line_and_back_side():
    front = L("CERTIFICATE OF REGISTRATION", "Regn. No.", "KA 05 MN 4821", "Chassis No.", "MA1TA2GH3J1234567", "Engine No.", "G4LAJM123456", "Owner's Name", "IMRAN SHEIKH")
    back = L("Maker's Name", "HYUNDAI MOTOR INDIA LTD", "Maker's Class", "I20 ASTA", "Fuel Used", "DIESEL", "Colour", "SILVER", "Date of Regn.", "02/11/2019")
    r = parse_rc({"front": front, "back": back})
    f = r["fields"]
    assert f["registration_no"]["value"] == "KA05MN4821"
    assert f["chassis_no"]["value"] == "MA1TA2GH3J1234567"
    assert f["maker"]["value"] == "Hyundai Motor India Ltd" and f["maker"]["source"] == "back"
    assert f["model"]["value"] == "I20 Asta" and f["fuel"]["value"] == "Diesel" and f["colour"]["value"] == "Silver"
    assert f["registration_date"]["value"] == "2019-11-02" and f["owner_name"]["value"] == "Imran Sheikh"


def test_mparivahan_screenshot_with_combined_maker_model_and_bh_series():
    shot = L("mParivahan", "Registration No", "22 BH 1234 AA", "Maker / Model", "TATA MOTORS LTD / NEXON XZ+", "Fuel Type", "PETROL/CNG", "Chassis No", "MAT123456ABC78901", "Registration Date", "10-06-2022")
    f = parse_rc({"front": shot})["fields"]
    assert f["registration_no"]["value"] == "22BH1234AA"
    assert f["maker"]["value"] == "Tata Motors Ltd" and f["model"]["value"] == "Nexon XZ+"
    assert f["fuel"]["value"] == "Petrol"
    assert f["chassis_no"]["value"] == "MAT123456ABC78901" and f["registration_date"]["value"] == "2022-06-10"


def test_masked_chassis_keeps_the_visible_tail_and_needs_six():
    r = parse_rc({"front": L("Regn. No: DL4CAV7099", "Chassis No: XXXXXXXXXXX123456")})
    assert r["fields"]["chassis_no"]["value"] == "123456" and r["fields"]["chassis_no"]["masked"] is True and r["chassis_last6"] == "123456"
    short = parse_rc({"front": L("Chassis No: ************12345")})
    assert short["fields"]["chassis_no"]["value"] is None and short["chassis_last6"] is None   # five visible characters are not enough


def test_unreadable_or_low_confidence_gives_nulls_never_a_guess():
    empty = parse_rc({"front": [], "back": []})
    assert empty["readable"] is False and all(v["value"] is None for k, v in empty["fields"].items())
    shaky = parse_rc({"front": L("Regn. No: MH12AB1234", "Chassis No: MA3FJEB1S00123456", conf=0.3)})
    assert shaky["fields"]["registration_no"]["value"] is None and shaky["fields"]["registration_no"]["confidence"] == 0.3
    assert shaky["fields"]["chassis_no"]["value"] is None and shaky["readable"] is False
    garbled = parse_rc({"front": L("Regn. No: MH12A81Z34", "Chassis No: 12345", "Engine No: AB", "Date of Regn: 45-13-2021")})
    f = garbled["fields"]
    assert f["registration_no"]["value"] is None and f["chassis_no"]["value"] is None and f["engine_no"]["value"] is None and f["registration_date"]["value"] is None


def test_a_plate_shaped_line_counts_without_its_label_but_the_better_read_wins():
    r = parse_rc({"front": [("MH 12 AB 1234", 0.8)], "back": [("Regn No: MH12AB1234", 0.97)]})
    assert r["fields"]["registration_no"]["value"] == "MH12AB1234" and r["fields"]["registration_no"]["source"] == "back"


def test_ocr_that_drops_spaces_is_repaired_for_known_makers_and_marked_unsure_otherwise():
    r = parse_rc({"front": L("Maker's Name: MARUTISUZUKIINDIALTD", "Model: SWIFTVXILEATHER", "Owner Name: RAHULKUMARSHARMA")})["fields"]
    assert r["maker"]["value"] == "Maruti Suzuki India Ltd" and r["maker"]["confidence"] == 0.93
    assert r["model"]["value"] == "SWIFTVXILEATHER" and r["model"]["confidence"] == 0.6      # not recoverable: shown for the customer to check
    assert r["owner_name"]["value"] == "RAHULKUMARSHARMA" and r["owner_name"]["confidence"] == 0.6


def test_haryana_smart_card_two_column_layout_pairs_by_row_not_reading_order():
    """Form-23A smart card: labels in one column, values in the next. OCR returns all labels first, then values,
    so next-line pairing gives 'Manufacturar' as the chassis. Boxes pair them by row instead."""
    def B(x0, y0, x1, y1):
        return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    rows = [("Regd.Owner", "RAVI KUMAR", 217), ("S/DWof", "MOHAN LAL", 247), ("Regn.Date", "15-08-2026", 311),
            ("Colour", "BROOKLYN CHRCL BLK M", 341), ("Fuel", "PETROL(E20)", 366), ("Manufacturar", "BAJAJ AUTO LTD", 444),
            ("Chassis No.", "MD2A11BX5TPA12345", 472), ("Engine No.", "PDXABC12345", 502), ("Model No.", "PULSAR N 160", 532)]
    lines = [("Regn.Number HR26AB1234", 0.97, B(242, 184, 578, 219))]
    lines += [(lab, 0.97, B(236, y, 380, y + 32)) for lab, _, y in rows]
    lines += [(val, 0.95, B(420, y + 3, 700, y + 35)) for _, val, y in rows]
    lines += [("OwnerSerial 01 R.L.W", 0.92, B(898, 688, 1186, 714)), ("Manufacturing Dt.", 0.97, B(685, 323, 889, 355))]
    r = parse_rc({"front": lines})
    f = r["fields"]
    assert f["registration_no"]["value"] == "HR26AB1234"
    assert f["owner_name"]["value"] == "Ravi Kumar"
    assert f["chassis_no"]["value"] == "MD2A11BX5TPA12345" and r["chassis_last6"] == "A12345"
    assert f["engine_no"]["value"] == "PDXABC12345"
    assert f["maker"]["value"] == "Bajaj Auto Ltd" and f["model"]["value"] == "Pulsar N 160"
    assert f["fuel"]["value"] == "Petrol" and f["colour"]["value"] == "Brooklyn Chrcl Blk M"
    assert f["registration_date"]["value"] == "2026-08-15"


def _boxed(rows):
    return [(t, c, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) for t, c, x0, y0, x1, y1 in rows]


def test_small_photo_rows_pair_by_alignment_not_by_leftmost():
    """On a small photo the next row's value starts further left than this row's value and is still inside the row
    tolerance. The best-aligned box must win, or the date is lost to the colour."""
    lines = _boxed([("Regn.Date", 0.99, 228, 319, 356, 351), ("15-08-2026", 1.0, 401, 316, 533, 340), ("07/2026", 1.0, 859, 315, 955, 342),
                    ("Colour", 0.99, 230, 348, 298, 372), ("BROOKLYN CHRCL BLK M", 0.99, 399, 342, 706, 364),
                    ("Fuel", 0.98, 228, 370, 277, 395), ("PETROL(E20)", 0.95, 399, 364, 562, 388)])
    f = parse_rc({"front": lines})["fields"]
    assert f["registration_date"]["value"] == "2026-08-15"
    assert f["colour"]["value"] == "Brooklyn Chrcl Blk M" and f["fuel"]["value"] == "Petrol"


def test_colour_never_takes_the_fuel_value_and_maker_spaces_are_restored_per_word():
    f = parse_rc({"front": L("Colour: PETROL(E20)", "Manufacturer: BAJAJAUTO LTD")})["fields"]
    assert f["colour"]["value"] is None
    assert f["maker"]["value"] == "Bajaj Auto Ltd"


def test_chassis_survives_common_ocr_slips():
    """VINs never contain I, O or Q, so those are misread 1/0. A misread label, a space inside the VIN, the next word glued on,
    or no label at all must not lose the chassis."""
    def chassis(*lines):
        return parse_rc({"front": L(*lines)})["fields"]["chassis_no"]["value"]
    assert chassis("Chassis No: MD2AI1BX5TPAI2345") == "MD2A11BX5TPA12345"     # I read for 1
    assert chassis("Chassis No: MD2A11BX5TPAO2345") == "MD2A11BX5TPA02345"     # O read for 0
    assert chassis("Chassls No.", "MD2A11BX5TPA12345") == "MD2A11BX5TPA12345"  # label misread
    assert chassis("Chassis No: MD2A11BX5 TPA12345") == "MD2A11BX5TPA12345"    # space inside
    assert chassis("Chassis No: MD2A11BX5TPA12345 Engine") == "MD2A11BX5TPA12345"  # next word glued on
    assert chassis("Owner Name: RAVI KUMAR", "MD2A11BX5TPA12345") == "MD2A11BX5TPA12345"  # no label at all
    assert chassis("Chassis No: XXXXXXXXXXXA12345") == "A12345"                # masked keeps working
    assert chassis("Owner Name: RAVI KUMAR", "Engine No: PDXABC12345") is None   # an engine number is not a chassis
