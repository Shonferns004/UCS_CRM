import openpyxl

wb = openpyxl.load_workbook(r'C:\Users\Shon\Desktop\pro\UCS_CRM\fro targets.xlsx', data_only=False)

with open(r'C:\Users\Shon\Desktop\pro\UCS_CRM\others\_dump_fro2.txt', 'w', encoding='utf-8') as f:
    for name in ['Station-wise Detail', 'Monthly Donors']:
        ws = wb[name]
        f.write('=' * 100 + '\n')
        f.write(f'SHEET: {name} rows={ws.max_row} cols={ws.max_column}\n')
        for row in ws.iter_rows(min_row=1, max_row=min(ws.max_row, 12), max_col=ws.max_column):
            vals = [('' if c.value is None else str(c.value)) for c in row]
            f.write(f'{row[0].row} | ' + ' | '.join(vals) + '\n')
        f.write('MERGED: ' + str(ws.merged_cells.ranges) + '\n')
        f.write('FREEZE: ' + str(ws.freeze_panes) + '\n')
        f.write('AUTOFILTER: ' + str(ws.auto_filter.ref) + '\n')
        f.write('COLDIMS: ' + str({k: v.width for k, v in ws.column_dimensions.items()}) + '\n')

    # style sample of summary header + a data row
    ws = wb['FRO Target Summary']
    for ref in ['A1', 'A3', 'B3', 'M3', 'A4', 'M4', 'M5', 'E4', 'L4', 'A42', 'M42']:
        c = ws[ref]
        f.write(f'{ref}: font={c.font.name},{c.font.sz},b={c.font.b}; fill={c.fill.fgColor.rgb if c.fill and c.fill.fgColor else None}; numfmt={c.number_format}; align={c.alignment.horizontal}\n')
