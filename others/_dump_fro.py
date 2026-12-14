import openpyxl

wb = openpyxl.load_workbook(r'C:\Users\Shon\Desktop\pro\UCS_CRM\fro targets.xlsx', data_only=False)

with open(r'C:\Users\Shon\Desktop\pro\UCS_CRM\others\_dump_fro.txt', 'w', encoding='utf-8') as f:
    for name in ['Method & Definitions', 'FRO Target Summary']:
        ws = wb[name]
        f.write('=' * 100 + '\n')
        f.write(f'SHEET: {name} rows={ws.max_row} cols={ws.max_column}\n')
        for row in ws.iter_rows(min_row=1, max_row=ws.max_row, max_col=ws.max_column):
            vals = [('' if c.value is None else str(c.value)) for c in row]
            if any(v.strip() for v in vals):
                f.write(f'{row[0].row} | ' + ' | '.join(vals) + '\n')
        f.write('\nMERGED: ' + str(ws.merged_cells.ranges) + '\n')
        f.write('COLDIMS: ' + str({k: v.width for k, v in ws.column_dimensions.items()}) + '\n')
        f.write('FREEZE: ' + str(ws.freeze_panes) + '\n')
