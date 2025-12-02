from fastapi import FastAPI
from pydantic import BaseModel
from typing import List, Dict

app = FastAPI()


class HistoryItem(BaseModel):
    citizenId: str
    field: str
    oldValue: str
    newValue: str
    category: str
    adminId: str
    substationId: str
    updatedAt: str


class HistoryPayload(BaseModel):
    items: List[HistoryItem]


@app.post("/summary")
def get_summary(payload: HistoryPayload):
    total = len(payload.items)
    simple = len([h for h in payload.items if h.category == "SIMPLE"])
    complex_ = len([h for h in payload.items if h.category == "COMPLEX"])
    return {
        "totalChanges": total,
        "simpleChanges": simple,
        "complexChanges": complex_
    }


@app.post("/citizen-report")
def citizen_report(payload: HistoryPayload):
    # এখানে চাইলে সর্ট, গ্রুপিং, ফরম্যাটিং করতে পারো
    return {
      "count": len(payload.items),
      "changes": payload.items
    }
