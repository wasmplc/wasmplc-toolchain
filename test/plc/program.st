PROGRAM main
VAR
  start AT %IX0.0 : BOOL;
  level AT %IW2 : INT;
  motor AT %QX0.0 : BOOL;
  count AT %QW2 : INT;
  average AT %QD4 : REAL;
  length AT %QW8 : INT;
END_VAR
VAR
  delay : TON;
  text : STRING;
END_VAR
delay(IN := start, PT := T#50ms);
motor := delay.Q;
count := count + 1;
average := average + (INT_TO_REAL(level) - average) / 4.0;
text := CONCAT('count ', INT_TO_STRING(count));
length := LEN(text);
END_PROGRAM
CONFIGURATION plc
RESOURCE r ON PLC
TASK t(INTERVAL := T#10ms, PRIORITY := 0);
PROGRAM i WITH t : main;
END_RESOURCE
END_CONFIGURATION
