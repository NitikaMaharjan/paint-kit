import { useContext, useState } from "react";
import ColorPaletteContext from "../../context/colorpalette/ColorPaletteContext";
import DrawContext from "../../context/draw/DrawContext";

export default function DoodleColorPaletteItem(props) {

    const { rank, label, probability, colors, setColorPaletteInUse } = props;

    const { saveUserColorPalette } = useContext(ColorPaletteContext);
    const { resetDoodleClassification } = useContext(DrawContext);

    const [saving, setSaving] = useState(false);

    const handleSave = async() => {
        setSaving(true);
        const saved = await saveUserColorPalette(label, colors);
        setSaving(false);
        if(saved){
            resetDoodleClassification();
        }
    }

    const handleUse = () => {
        setColorPaletteInUse({ color_palette_name: label, colors: colors });
        resetDoodleClassification();
    }

    return (
        <div className="color-palette-item" style={{height: "min-content", border: "1px solid rgba(0, 0, 0, 0.3)", padding: "6px"}}>
            <div className="flex items-center justify-between mb-2" style={{fontSize: "12px"}}>
                <h1><b>{rank}. {label}</b></h1>
                <p>{(probability*100).toFixed(1)}%</p>
            </div>
            {
                colors.length !== 0 ?
                    <>
                        <div style={{display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: "2px"}}>
                            {
                                colors.map((a_color)=>{
                                    return <div key={a_color} title={a_color} style={{height: "32px", width: "32px", backgroundColor: `${a_color}`}}></div>
                                }).reverse()
                            }
                        </div>
                        <div className="flex justify-end gap-2 mt-2">
                            <button className="action-button" disabled={saving} onClick={handleSave}>{saving?"Saving...":"Save"}</button>
                            <button className="action-button" disabled={saving} onClick={handleUse}>Use</button>
                        </div>
                    </>
                :
                    <p style={{fontSize: "12px"}}>No color palette available for this doodle.</p>
            }
        </div>
    );
}
