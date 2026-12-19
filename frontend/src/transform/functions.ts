// BigQuery functions offered in the Transformation Editor's Functions list.
// Each entry is inserted as its template; the editor places the cursor at the first "(".

export interface FunctionDef {
  name: string;
  template: string;
  family: string;
  help: string;
}

const f = (family: string, template: string, help: string): FunctionDef => ({
  family,
  template,
  help,
  name: template.slice(0, template.indexOf("(")),
});

export const FUNCTIONS: FunctionDef[] = [
  // String
  f("String", "CONCAT(a, b)", "Join strings"),
  f("String", "LOWER(s)", "Lower case"),
  f("String", "UPPER(s)", "Upper case"),
  f("String", "INITCAP(s)", "Title case"),
  f("String", "TRIM(s)", "Remove spaces at both ends"),
  f("String", "LENGTH(s)", "Number of characters"),
  f("String", "SUBSTR(s, start, length)", "Part of a string, counting from 1"),
  f("String", "LEFT(s, n)", "First n characters"),
  f("String", "RIGHT(s, n)", "Last n characters"),
  f("String", "REPLACE(s, find, replacement)", "Replace every match of plain text"),
  f("String", "REGEXP_CONTAINS(s, r'pattern')", "True when the pattern matches"),
  f("String", "REGEXP_EXTRACT(s, r'pattern')", "First match (or first group)"),
  f("String", "REGEXP_REPLACE(s, r'pattern', replacement)", "Replace every pattern match"),
  f("String", "SPLIT(s, ',')[SAFE_OFFSET(0)]", "Part of a delimited string, counting from 0"),
  f("String", "STARTS_WITH(s, prefix)", "True when s starts with prefix"),
  f("String", "ENDS_WITH(s, suffix)", "True when s ends with suffix"),
  f("String", "LPAD(s, length, '0')", "Pad on the left"),
  f("String", "FORMAT('%d items', n)", "Format values into a string"),
  // Conversion
  f("Conversion", "SAFE_CAST(x AS INT64)", "Convert, or NULL when it fails"),
  f("Conversion", "SAFE_CAST(x AS FLOAT64)", "Convert to a number, or NULL"),
  f("Conversion", "SAFE_CAST(x AS STRING)", "Convert to text"),
  f("Conversion", "SAFE.PARSE_DATE('%d/%m/%Y', s)", "Read a date in a given format"),
  f("Conversion", "SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', s)", "Read a timestamp in a given format"),
  f("Conversion", "FORMAT_DATE('%Y-%m', d)", "Write a date as text"),
  // Maths
  f("Maths", "ROUND(x, 2)", "Round to decimal places"),
  f("Maths", "ABS(x)", "Absolute value"),
  f("Maths", "SAFE_DIVIDE(a, b)", "Divide, or NULL when b is 0"),
  f("Maths", "MOD(a, b)", "Remainder"),
  f("Maths", "POW(x, y)", "x to the power y"),
  f("Maths", "SQRT(x)", "Square root"),
  f("Maths", "LN(x)", "Natural log"),
  f("Maths", "LOG10(x)", "Log base 10"),
  f("Maths", "FLOOR(x)", "Round down"),
  f("Maths", "CEIL(x)", "Round up"),
  f("Maths", "GREATEST(a, b)", "Largest value"),
  f("Maths", "LEAST(a, b)", "Smallest value"),
  // Date and time
  f("Date and time", "CURRENT_DATE()", "Today"),
  f("Date and time", "DATE(ts)", "Date part of a timestamp"),
  f("Date and time", "DATE_DIFF(d1, d2, DAY)", "Days (or other units) between dates"),
  f("Date and time", "TIMESTAMP_DIFF(t1, t2, MINUTE)", "Minutes (or other units) between timestamps"),
  f("Date and time", "DATE_ADD(d, INTERVAL 1 DAY)", "Add to a date"),
  f("Date and time", "DATE_TRUNC(d, MONTH)", "Start of the month (or other grain)"),
  f("Date and time", "TIMESTAMP_TRUNC(ts, DAY)", "Start of the day (or other grain)"),
  f("Date and time", "EXTRACT(YEAR FROM d)", "Year, month, day, hour, ..."),
  f("Date and time", "EXTRACT(DAYOFWEEK FROM d)", "Day of week, Sunday = 1"),
  // Conditional
  f("Conditional", "IF(condition, a, b)", "a when the condition is true, else b"),
  f("Conditional", "CASE WHEN condition THEN a ELSE b END", "First matching branch"),
  f("Conditional", "COALESCE(a, b)", "First value that is not NULL"),
  f("Conditional", "IFNULL(a, b)", "b when a is NULL"),
  f("Conditional", "NULLIF(a, b)", "NULL when a equals b"),
  // Geography
  f("Geography", "ST_GEOGPOINT(longitude, latitude)", "Point from longitude and latitude"),
  f("Geography", "ST_DISTANCE(g1, g2)", "Distance in metres"),
  f("Geography", "ST_X(point)", "Longitude of a point"),
  f("Geography", "ST_Y(point)", "Latitude of a point"),
  // Hashing
  f("Other", "FARM_FINGERPRINT(s)", "64-bit hash of a value"),
  f("Other", "TO_HEX(MD5(s))", "MD5 hash as hex"),
  f("Other", "NET.HOST(url)", "Host name of a URL"),
];
