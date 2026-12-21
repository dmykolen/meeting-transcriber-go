package media

import (
	"encoding/binary"
	"errors"
	"io"
	"os"

	gowav "github.com/go-audio/wav"
)

func Join(to string, parts ...string) (err error) {
	out, err := os.Create(to)
	if err != nil {
		return err
	}
	defer func() {
		if closed := out.Close(); err == nil {
			err = closed
		}
		if err != nil {
			_ = os.Remove(to)
		}
	}()
	var format [3]uint32
	var written int64
	if _, err := out.Write(make([]byte, 44)); err != nil {
		return err
	}
	for _, path := range parts {
		if err := func() error {
			f, err := os.Open(path)
			if err != nil {
				return err
			}
			defer f.Close()
			d := gowav.NewDecoder(f)
			if err := d.FwdToPCM(); err != nil {
				return err
			}
			this := [3]uint32{uint32(d.NumChans), d.SampleRate, uint32(d.BitDepth)}
			if format == [3]uint32{} {
				format = this
			}
			if this != format || d.WavAudioFormat != 1 {
				return errors.New("the two recordings have different sound formats")
			}
			n, err := io.CopyN(out, d.PCMChunk.R, d.PCMLen())
			written += n
			if errors.Is(err, io.EOF) {
				return nil
			}
			return err
		}(); err != nil {
			return err
		}
	}
	block := format[0] * format[2] / 8
	head := append([]byte("RIFF"), binary.LittleEndian.AppendUint32(nil, uint32(36+written))...)
	head = append(head, "WAVEfmt "...)
	head = binary.LittleEndian.AppendUint32(head, 16)
	head = binary.LittleEndian.AppendUint16(head, 1)
	head = binary.LittleEndian.AppendUint16(head, uint16(format[0]))
	head = binary.LittleEndian.AppendUint32(head, format[1])
	head = binary.LittleEndian.AppendUint32(head, format[1]*block)
	head = binary.LittleEndian.AppendUint16(head, uint16(block))
	head = binary.LittleEndian.AppendUint16(head, uint16(format[2]))
	head = append(head, "data"...)
	head = binary.LittleEndian.AppendUint32(head, uint32(written))
	_, err = out.WriteAt(head, 0)
	return err
}
