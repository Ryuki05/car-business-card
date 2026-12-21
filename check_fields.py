from pypdf import PdfReader

pdf1_path = "提出資料①今日やること宣言_入力できる版.pdf"
pdf2_path = "提出資料②中間面談の記録と1月にやる変更リスト_入力できる版.pdf"

def check_fields(pdf_path):
    """PDFのフォームフィールドを確認"""
    reader = PdfReader(pdf_path)
    fields = reader.get_fields()
    
    if fields:
        print(f"\n{pdf_path} のフィールド:")
        print(f"総数: {len(fields)}")
        for i, (key, field_info) in enumerate(fields.items(), 1):
            print(f"  {i}. {key}: {field_info.get('/FT')} - {field_info.get('/V')}")
    else:
        print(f"\n{pdf_path}: フィールドなし")

check_fields(pdf1_path)
check_fields(pdf2_path)
