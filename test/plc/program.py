# A program in Python: scan() is called every cycle.
class Average:
    def __init__(self, n):
        self.last = [0] * n
        self.next = 0

    def add(self, x):
        self.last[self.next] = x
        self.next = (self.next + 1) % len(self.last)
        return sum(self.last) / len(self.last)


level = Average(4)
faults = 0


def scan(x):
    global faults
    try:
        if x < 0:
            raise ValueError("sensor")
        return level.add(x)
    except ValueError:
        faults += 1
        return -1.0 * faults
